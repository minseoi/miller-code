// 복사본 모드의 호스트 쪽: 공유한 작업 공간의 파일 목록과 내용을 주고, 바뀌면 알린다.
// 기기(mirror.js)는 목록을 받아 자기 쪽 복사본과 견주고 다른 파일만 받는다. 방향은 호스트 → 기기 한쪽뿐이다.
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const MAX_FILE = 16 * 1024 * 1024 // 이보다 큰 파일은 옮기지 않는다(base64와 암호화를 거쳐도 연결의 한 번 크기 한도 64MB 아래)
const SKIP = /(^|\/)(\.git|node_modules)(\/|$)/ // git이 아닌 폴더를 훑을 때와 변경 알림에서 뺀다

const run = (cwd, args) => new Promise((resolve, reject) => {
  execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
})

// 작업 공간 안의 상대 경로만 받는다. 바깥을 가리키면 던진다.
function resolveInside(dir, rel) {
  const name = String(rel)
  const target = path.resolve(dir, name)
  const relative = path.relative(dir, target)
  if (!name || !relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('작업 공간 밖의 경로입니다')
  return target
}

// git 저장소면 git이 다루는 파일(추적 중인 것과 무시하지 않은 새 파일)을, 아니면 .git과 node_modules를 뺀 전부를 쓴다.
async function listPaths(dir) {
  try {
    const out = await run(dir, ['ls-files', '-z', '-c', '-o', '--exclude-standard'])
    return [...new Set(out.toString('utf8').split('\0').filter(Boolean))]
  } catch {
    const found = []
    const walk = async (rel) => {
      const entries = await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const child = rel ? `${rel}/${entry.name}` : entry.name
        if (SKIP.test(child)) continue
        if (entry.isDirectory()) await walk(child)
        else found.push(child)
      }
    }
    await walk('')
    return found
  }
}

// [{ path, size, mtime, mode, link? }]. 지워졌거나 폴더(서브모듈)이거나 너무 큰 파일은 뺀다.
async function manifest(dir) {
  const files = []
  for (const rel of await listPaths(dir)) {
    const stat = await fs.promises.lstat(path.join(dir, rel)).catch(() => null)
    if (!stat) continue
    if (stat.isSymbolicLink()) {
      files.push({ path: rel, size: 0, mtime: Math.trunc(stat.mtimeMs), mode: 0o777, link: await fs.promises.readlink(path.join(dir, rel)) })
    } else if (stat.isFile() && stat.size <= MAX_FILE) {
      files.push({ path: rel, size: stat.size, mtime: Math.trunc(stat.mtimeMs), mode: stat.mode & 0o111 ? 0o755 : 0o644 })
    }
  }
  return files
}

async function read(dir, rel) {
  const file = resolveInside(dir, rel)
  const stat = await fs.promises.lstat(file)
  if (!stat.isFile()) throw new Error('파일이 아닙니다')
  if (stat.size > MAX_FILE) throw new Error('파일이 너무 큽니다')
  return { data: (await fs.promises.readFile(file)).toString('base64'), mtime: Math.trunc(stat.mtimeMs), size: stat.size }
}

// 작업 공간마다 감시 하나를 여러 기기가 같이 쓴다. 목록에 든 파일의 폴더만 감시한다
// (node_modules까지 통째로 보는 재귀 감시는 inotify를 많이 쓴다). 새 폴더는 부모 폴더의 알림으로 목록을 다시 읽을 때 더한다.
function createWatchers({ onChange }) {
  const spaces = new Map() // dir -> { clients: Set, dirs: Map<rel, FSWatcher>, timer }

  function fire(dir, space) {
    clearTimeout(space.timer)
    space.timer = setTimeout(() => {
      refresh(dir, space).catch(() => {})
      onChange(dir, space.clients)
    }, 150)
  }

  function watchDir(dir, space, rel) {
    if (space.dirs.has(rel)) return
    try {
      const watcher = fs.watch(path.join(dir, rel), (_event, name) => {
        const changed = name ? (rel ? `${rel}/${name}` : String(name)) : rel
        if (!SKIP.test(changed)) fire(dir, space)
      })
      watcher.on('error', () => { watcher.close(); space.dirs.delete(rel) })
      space.dirs.set(rel, watcher)
    } catch {}
  }

  // 목록의 파일이 든 폴더를 모두 감시하고, 사라진 폴더의 감시는 닫는다.
  async function refresh(dir, space) {
    const wanted = new Set([''])
    for (const rel of await listPaths(dir)) {
      for (let parent = path.posix.dirname(rel); parent !== '.'; parent = path.posix.dirname(parent)) wanted.add(parent)
    }
    if (!spaces.has(dir)) return
    for (const [rel, watcher] of space.dirs) if (!wanted.has(rel)) { watcher.close(); space.dirs.delete(rel) }
    for (const rel of wanted) watchDir(dir, space, rel)
  }

  return {
    async add(dir, client) {
      let space = spaces.get(dir)
      if (!space) {
        space = { clients: new Set(), dirs: new Map(), timer: null }
        spaces.set(dir, space)
        await refresh(dir, space)
      }
      space.clients.add(client)
    },
    remove(dir, client) {
      const space = spaces.get(dir)
      if (!space) return
      space.clients.delete(client)
      if (space.clients.size) return
      clearTimeout(space.timer)
      for (const watcher of space.dirs.values()) watcher.close()
      spaces.delete(dir)
    },
    // 끊긴 기기나 공유를 끈 공간의 감시를 정리한다.
    forget(client) { for (const dir of [...spaces.keys()]) this.remove(dir, client) },
    close() { for (const [dir, space] of [...spaces]) for (const client of [...space.clients]) this.remove(dir, client) },
  }
}

module.exports = { manifest, read, createWatchers, resolveInside, MAX_FILE }
