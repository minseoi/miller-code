// 복사본 모드의 기기 쪽: 원격 작업 공간의 파일을 이 컴퓨터의 폴더에 받아 두고, 호스트에서 바뀌면 따라 맞춘다.
// 작업(Claude, 터미널)은 그대로 호스트에서 하고, 이 컴퓨터에서는 복사본으로 앱을 띄워 보는 데 쓴다.
// 방향은 호스트 → 이 컴퓨터 한쪽뿐이다. 복사본에서 고친 파일은 다음에 맞출 때 호스트의 것으로 돌아간다.
// 호스트가 목록에 넣지 않는 파일(.gitignore에 든 node_modules, build 등)은 건드리지 않는다.
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { resolveInside } = require('./sync')
const { parseSpace } = require('./hosts')

const PARALLEL = 8

const sameFile = (stat, entry) => (entry.link !== undefined
  ? stat.isSymbolicLink()
  : stat.isFile() && stat.size === entry.size && Math.trunc(stat.mtimeMs) === entry.mtime)

async function writeEntry(target, entry, data) {
  const existing = await fs.promises.lstat(target).catch(() => null)
  if (existing?.isDirectory()) await fs.promises.rm(target, { recursive: true, force: true })
  await fs.promises.mkdir(path.dirname(target), { recursive: true })
  if (entry.link !== undefined) {
    await fs.promises.rm(target, { force: true })
    await fs.promises.symlink(entry.link, target)
    return
  }
  // 반쯤 쓴 파일을 실행하지 않게 옆에 쓰고 이름을 바꾼다. 수정 시각을 호스트와 맞춰 두면 다음에 견줄 때 다시 받지 않는다.
  const temp = `${target}.miller-sync`
  await fs.promises.writeFile(temp, data, { mode: entry.mode })
  await fs.promises.chmod(temp, entry.mode)
  await fs.promises.rename(temp, target)
  // 초 단위 소수로 넘기면 밀리초가 하나 내려앉기도 해서(…177.9999) 밀리초 한가운데를 준다.
  const mtime = (entry.mtime + 0.5) / 1000
  await fs.promises.utimes(target, mtime, mtime)
}

// 호스트가 요청을 모르면 그 컴퓨터의 Miller Code가 예전 코드로 돌고 있는 것이다(켠 뒤에 업데이트했거나 다시 켜지 않았다).
const UNKNOWN = /알 수 없는 요청/
const hostMessage = (err) => (UNKNOWN.test(err.message)
  ? '호스트의 Miller Code가 미러를 모릅니다. 호스트 컴퓨터에서 Miller Code를 최신으로 업데이트하고 다시 켜 주세요(헤드리스 서버는 서비스 재시작).'
  : err.message)

// 지운 파일의 빈 부모 폴더를 복사본 폴더 바로 아래까지 지운다.
async function prune(root, file) {
  for (let dir = path.dirname(file); dir.length > root.length && dir.startsWith(root); dir = path.dirname(dir)) {
    try { await fs.promises.rmdir(dir) } catch { return }
  }
}

async function pool(items, fn) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (next < items.length) await fn(items[next++])
  }))
}

const safeName = (name) => String(name).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'host'

// send(channel, ...args)로 창에 상태를 알린다: 'mirror:status', 공간, { state, dir, files, error, at }.
// 맞추는 중에는 progress { phase: list|check|fetch, files, totalFiles, bytes, totalBytes }로 어디까지 했는지 알린다.
// state는 syncing(맞추는 중) | synced(맞음) | offline(호스트와 끊김) | error.
function createMirrors(hosts, { dataDir, send = () => {}, root = path.join(os.homedir(), 'miller-code') }) {
  const configFile = path.join(dataDir, 'mirrors.json')
  const stateDir = path.join(dataDir, 'mirrors')
  const readConfig = () => { try { return JSON.parse(fs.readFileSync(configFile, 'utf8')) } catch { return {} } }
  const writeConfig = (config) => {
    fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(`${configFile}.tmp`, JSON.stringify(config, null, 2))
    fs.renameSync(`${configFile}.tmp`, configFile)
  }
  const stateFile = (key) => path.join(stateDir, `${crypto.createHash('sha1').update(key).digest('hex')}.json`)
  // 지난번에 받아 둔 파일 목록. 호스트에서 사라진 파일 중 이 목록에 있는 것만 지운다.
  const readState = (key) => { try { return JSON.parse(fs.readFileSync(stateFile(key), 'utf8')) } catch { return { files: [] } } }
  const writeState = (key, state) => {
    fs.mkdirSync(stateDir, { recursive: true })
    fs.writeFileSync(stateFile(key), JSON.stringify(state))
  }

  const mirrors = new Map() // 공간 -> { key, host, remote, dir, status, running, dirty, timer }
  const watchedHosts = new Set()

  function setStatus(m, change) {
    m.status = { ...m.status, ...change, dir: m.dir, at: Date.now() }
    send('mirror:status', m.key, m.status)
  }

  // 호스트가 붙어 있는데 답을 안 주면(큰 저장소를 훑다 멈춤 등) 이만큼 기다리고 이번 맞추기를 접는다.
  const MANIFEST_TIMEOUT = 60000
  const READ_TIMEOUT = 120000 // 16MB 파일을 느린 릴레이로 받는 시간

  async function reconcile(m) {
    if (m.running) { m.dirty = true; return }
    m.running = true
    const conn = hosts.connection(m.host)
    try {
      do {
        m.dirty = false
        if (!mirrors.has(m.key)) return
        // 진행률은 단계마다 센다: 목록 받기(list, 셀 수 없음) → 견주기(check, 파일 수) → 받기(fetch, 크기).
        // 큰 저장소는 견주기가 오래 걸려서, 받을 때만 세면 한참 동안 퍼센트 없이 돌기만 했다.
        // 창에는 0.25초에 한 번만 알린다(파일이 많으면 알림이 쏟아진다).
        let progress = { phase: 'list', files: 0, totalFiles: 0, bytes: 0, totalBytes: 0 }
        let shown = 0
        const run = m.run = (m.run ?? 0) + 1
        const report = (force) => {
          if (!force && Date.now() - shown < 250) return
          shown = Date.now()
          if (m.run === run && m.status.state === 'syncing') setStatus(m, { progress: { ...progress } }) // 실패로 접은 뒤 남은 일꾼이 알리지 않게
        }
        setStatus(m, { state: 'syncing', error: '', progress: { ...progress } })
        const list = await conn.callWithin(MANIFEST_TIMEOUT, 'sync:manifest', m.remote)
        const wanted = new Map(list.map((entry) => [entry.path, entry]))
        const stale = []
        progress = { phase: 'check', files: 0, totalFiles: list.length, bytes: 0, totalBytes: 0 }
        report(true)
        for (const entry of list) {
          const target = resolveInside(m.dir, entry.path) // 호스트가 복사본 밖을 가리키면 여기서 멈춘다
          const stat = await fs.promises.lstat(target).catch(() => null)
          if (!stat || !sameFile(stat, entry)) stale.push(entry)
          else if (entry.link !== undefined && await fs.promises.readlink(target) !== entry.link) stale.push(entry)
          progress.files++
          report(false)
        }
        progress = { phase: 'fetch', files: 0, totalFiles: stale.length, bytes: 0, totalBytes: stale.reduce((sum, e) => sum + (e.size || 0), 0) }
        if (stale.length) report(true)
        const fetchEntry = async (entry) => {
          if (entry.link !== undefined) return writeEntry(resolveInside(m.dir, entry.path), entry)
          const got = await conn.callWithin(READ_TIMEOUT, 'sync:read', m.remote, entry.path).catch((err) => {
            if (conn.status !== 'connected') throw err // 끊겼으면 이번 맞추기를 접는다. 다시 붙으면 처음부터 견준다
            return null // 그새 지워졌으면 다음에 맞춘다
          })
          if (got) await writeEntry(resolveInside(m.dir, entry.path), { ...entry, mtime: got.mtime }, Buffer.from(got.data, 'base64'))
        }
        await pool(stale, async (entry) => {
          try { await fetchEntry(entry) } finally {
            progress.files++
            progress.bytes += entry.size || 0
            report(false)
          }
        })
        for (const rel of readState(m.key).files) {
          if (wanted.has(rel)) continue
          let target
          try { target = resolveInside(m.dir, rel) } catch { continue }
          await fs.promises.rm(target, { force: true })
          await prune(m.dir, target)
        }
        writeState(m.key, { files: [...wanted.keys()] })
        setStatus(m, { state: 'synced', files: list.length, changed: stale.length, progress: undefined })
      } while (m.dirty)
    } catch (err) {
      setStatus(m, conn.status === 'connected'
        ? { state: 'error', error: hostMessage(err), progress: undefined }
        : { state: 'offline', error: conn.error || '호스트와 연결이 끊겼습니다', progress: undefined })
    } finally {
      m.running = false
      // 실패로 끝난 사이에 들어온 변경 알림이나 다시 붙은 뒤의 맞추기 요청을 버리지 않는다.
      if (m.dirty && mirrors.has(m.key) && conn.status === 'connected') reconcile(m)
    }
  }

  // 호스트에 감시를 걸고 처음부터 견준다. 다시 붙을 때마다 부른다(끊긴 사이에 바뀐 것을 메운다).
  async function start(m) {
    const conn = hosts.connection(m.host)
    if (conn.status !== 'connected') return setStatus(m, { state: 'offline', error: conn.error || '' })
    try {
      await conn.call('sync:watch', m.remote)
    } catch (err) {
      if (UNKNOWN.test(err.message)) return setStatus(m, { state: 'error', error: hostMessage(err) })
    }
    await reconcile(m)
  }

  function watchHost(host) {
    if (watchedHosts.has(host)) return
    watchedHosts.add(host)
    const conn = hosts.connection(host)
    const ofHost = () => [...mirrors.values()].filter((m) => m.host === host)
    conn.on('connected', () => { for (const m of ofHost()) start(m) })
    conn.on('status', (status, error) => {
      if (status !== 'connected') for (const m of ofHost()) setStatus(m, { state: 'offline', error })
    })
    conn.on('event', (message) => {
      if (message.event !== 'sync') return
      for (const m of ofHost()) {
        if (m.remote !== message.space) continue
        clearTimeout(m.timer)
        m.timer = setTimeout(() => reconcile(m), 100)
      }
    })
  }

  function open(key, dir) {
    const { host, dir: remote } = parseSpace(key)
    const m = { key, host, remote, dir, status: { state: 'offline', dir }, running: false, dirty: false, timer: null }
    mirrors.set(key, m)
    watchHost(host)
    start(m)
    return m
  }

  // 새 미러 폴더: ~/miller-code/<호스트>/<폴더 이름>(앱 이름을 딴 폴더). 이미 다른 것이 든 폴더면 뒤에 번호를 붙인다.
  // 예전에 ~/Miller 아래 만든 미러는 설정에 적힌 자리를 그대로 쓴다.
  function pickDir(key, hostName) {
    const base = path.join(root, safeName(hostName), safeName(path.basename(parseSpace(key).dir)))
    const used = new Set(Object.values(readConfig()).map((c) => c.dir))
    for (let n = 1; ; n++) {
      const dir = n === 1 ? base : `${base}-${n}`
      if (used.has(dir)) continue
      try { if (fs.readdirSync(dir).length) continue } catch {}
      return dir
    }
  }

  return {
    // 저장해 둔 복사본을 다시 맞추기 시작한다(앱을 켤 때).
    init() { for (const [key, { dir, off }] of Object.entries(readConfig())) if (!off) open(key, dir) },
    list: () => Object.fromEntries([...mirrors].map(([key, m]) => [key, m.status])),
    dirOf: (key) => mirrors.get(key)?.dir ?? null,
    enable(key, hostName) {
      if (mirrors.has(key)) return mirrors.get(key).dir
      // 껐다가 다시 켜면 받아 두었던 폴더를 그대로 쓴다(이 컴퓨터에서 설치한 node_modules도 남아 있다).
      const before = readConfig()[key]
      const reuse = before?.dir && fs.existsSync(before.dir)
      const dir = reuse ? before.dir : pickDir(key, hostName ?? parseSpace(key).host)
      fs.mkdirSync(dir, { recursive: true })
      writeConfig({ ...readConfig(), [key]: { dir } })
      if (!reuse) writeState(key, { files: [] })
      return open(key, dir).dir
    },
    // 맞추기를 멈춘다. 받아 둔 파일과 폴더 자리는 남겨 두어 다시 켜면 이어 쓴다.
    disable(key) {
      const m = mirrors.get(key)
      if (!m) return
      mirrors.delete(key)
      clearTimeout(m.timer)
      writeConfig({ ...readConfig(), [key]: { dir: m.dir, off: true } })
      hosts.connection(m.host).send('sync:unwatch', m.remote)
      send('mirror:status', key, null)
    },
    sync: (key) => { const m = mirrors.get(key); if (m) start(m) },
  }
}

module.exports = { createMirrors }
