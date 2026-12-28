// 작업 폴더의 Git. 사용자의 git과 설정을 그대로 쓰고, 실패하면 git이 낸 메시지를 그대로 던진다.
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

// 터미널의 git은 GitHub 암호를 물어볼 수 있지만 여기서는 물을 곳이 없다. 자격 증명 도우미를 따로 두지 않은 컴퓨터에서도
// gh로 로그인해 두었으면 푸시·받기가 되도록, GitHub 주소에만 gh를 자격 증명 도우미로 덧붙인다(사용자 설정이 먼저 쓰인다).
// 앱(맥)은 PATH가 짧아 Homebrew 자리도 찾아본다.
const gh = [...(process.env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
  .map((dir) => path.join(dir, 'gh')).find((file) => { try { fs.accessSync(file, fs.constants.X_OK); return true } catch { return false } })
const ghCredential = gh && !process.env.GIT_CONFIG_COUNT
  ? { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.https://github.com.helper', GIT_CONFIG_VALUE_0: `!'${gh}' auth git-credential` }
  : {}

const NETWORK_TIMEOUT = 120000

function run(cwd, args, { input, timeout } = {}) {
  const env = {
    ...process.env,
    LANGUAGE: 'en', // 저장소가 아니라는 메시지를 알아볼 수 있게 한다
    GIT_LITERAL_PATHSPECS: '1', // 파일 이름의 *나 [를 패턴으로 읽지 않는다
    GIT_OPTIONAL_LOCKS: '0', // 자동 새로고침이 터미널의 git과 잠금을 다투지 않게 한다
    // 입력할 터미널이 없으므로 암호나 편집기를 기다리며 멈추지 않고 바로 실패하거나 기본값을 쓴다.
    GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', SSH_ASKPASS: '/usr/bin/false', SSH_ASKPASS_REQUIRE: 'force',
    ...ghCredential,
  }
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, env, timeout, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      if (err.code === 'ENOENT') return reject(new Error('git을 찾을 수 없습니다'))
      if (err.killed) return reject(new Error('응답이 없어 중단했습니다'))
      const message = (stderr || stdout).trim() || err.message
      // 암호를 물을 곳이 없어 실패한 경우는 무엇을 하면 되는지 알린다.
      if (/could not read (Username|Password)|terminal prompts disabled/.test(message)) {
        return reject(new Error(`${message}\n\n원격 저장소에 로그인돼 있지 않습니다. 이 컴퓨터의 터미널에서 gh auth login(GitHub)을 하거나 git 자격 증명 도우미를 설정해 주세요.`))
      }
      reject(new Error(message))
    })
    child.stdin.on('error', () => {}) // git이 입력을 읽기 전에 끝난 경우. 결과는 위에서 처리한다
    child.stdin.end(input)
  })
}

function parseStatus(text) {
  const status = { branch: '', upstream: null, ahead: 0, behind: 0, empty: false, files: [] }
  const rows = text.split('\0')
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row.startsWith('# branch.head ')) status.branch = row.slice(14)
    else if (row === '# branch.oid (initial)') status.empty = true
    else if (row.startsWith('# branch.upstream ')) status.upstream = row.slice(18)
    else if (row.startsWith('# branch.ab ')) [status.ahead, status.behind] = row.slice(12).split(' ').map((n) => Math.abs(n))
    else if (row[0] === '?') status.files.push({ path: row.slice(2), state: 'U', work: 'U', staged: false, unstaged: true })
    else if ('12u'.includes(row[0] || ' ')) {
      // 경로 앞에 있는 칸 수가 종류마다 다르다. 경로에는 빈칸이 있을 수 있다.
      const [, index, work] = row.match(/^. (.)(.)/)
      const path = row.split(' ').slice({ 1: 8, 2: 9, u: 10 }[row[0]]).join(' ')
      // index: 스테이지된 쪽 상태, work: 아직 스테이지하지 않은 쪽 상태 ('.'은 바뀐 것 없음)
      const file = row[0] === 'u'
        ? { path, state: 'C', work: 'C', staged: false, unstaged: true }
        : { path, state: index === '.' ? work : index, index, work, staged: index !== '.', unstaged: work !== '.' }
      if (row[0] === '2') file.from = rows[++i]
      status.files.push(file)
    }
  }
  return status
}

// 커밋마다 그래프에서 놓일 칸과 이어질 선을 정한다. 커밋은 자식이 부모보다 먼저 와야 한다.
// top: 위에서 이 커밋으로 모이는 칸, pass: 그냥 지나가는 칸, bottom: 이 커밋에서 부모로 나가는 칸
// main(기본 브랜치)이 있으면 맨 왼쪽 칸을 main 줄로 비워 둔다. main 끝보다 위쪽은 커밋이 없어 점선(dashed)으로 그린다.
function layoutGraph(commits, main = null) {
  const keep = main && commits.some((c) => c.hash === main) // main 끝이 불러온 커밋 안에 있을 때만
  let lanes = keep ? [main] : [] // 칸마다 다음에 나올 커밋
  let dashed = keep
  const onMain = new Set()
  for (let hash = keep ? main : null; hash && !onMain.has(hash);) {
    onMain.add(hash)
    hash = commits.find((c) => c.hash === hash)?.parents[0]
  }
  const free = () => {
    const i = lanes.indexOf(null, keep ? 1 : 0)
    return i < 0 ? Math.max(lanes.length, keep ? 1 : 0) : i
  }
  return commits.map((commit, row) => {
    // 첫 줄 위에는 커밋이 없으니 비워 둔 main 칸이 있어도 위로 나가는 선은 없다.
    const top = lanes.flatMap((hash, i) => (row > 0 && hash === commit.hash ? [i] : []))
    const pass = lanes.flatMap((hash, i) => (hash && hash !== commit.hash ? [i] : []))
    const column = onMain.has(commit.hash) ? 0 : top[0] ?? free()
    const rowDashed = dashed
    if (commit.hash === main) dashed = false
    lanes = lanes.map((hash) => (hash === commit.hash ? null : hash))
    while (lanes.length <= column) lanes.push(null)
    const bottom = commit.parents.map((parent, n) => {
      let lane = n === 0 && onMain.has(commit.hash) ? 0 : lanes.indexOf(parent)
      if (lane < 0) lane = n === 0 ? column : free()
      lanes[lane] = parent
      return lane
    })
    while (lanes.length && !lanes.at(-1)) lanes.pop()
    // 다른 브랜치가 줄 중간 커밋을 가리키면 거기서 옆으로 짧은 가지를 그려 갈라지는 자리를 보여 준다.
    const used = new Set([column, ...top, ...pass, ...bottom])
    let stub = null
    const mainRef = (r) => /^(origin\/)?(main|master)$/.test(r)
    if (top.length && commit.refs?.some((r) => !r.startsWith('tag: ') && !r.startsWith('HEAD') && !mainRef(r))) {
      stub = column + 1
      while (used.has(stub)) stub++
    }
    return { ...commit, column, top, pass, bottom, stub, dashed: rowDashed }
  })
}

// 맨 왼쪽 줄에 둘 기본 브랜치의 커밋. 없으면 null
async function mainCommit(root) {
  for (const ref of ['refs/heads/main', 'refs/heads/master', 'refs/remotes/origin/main', 'refs/remotes/origin/master']) {
    const hash = await run(root, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]).catch(() => '')
    if (hash.trim()) return hash.trim()
  }
  return null
}

// all이 아니면 지금 브랜치(HEAD)의 커밋만 본다.
async function log(root, limit, all) {
  const out = await run(root, ['log', ...(all ? ['--branches', '--remotes', '--tags'] : []), 'HEAD', '--date-order', `--max-count=${limit}`,
    '--format=%H%x1f%P%x1f%an%x1f%at%x1f%D%x1f%s%x1e'])
  const main = all ? await mainCommit(root) : null
  return layoutGraph(out.split('\x1e\n').filter(Boolean).map((row) => {
    const [hash, parents, author, time, refs, subject] = row.split('\x1f')
    return { hash, parents: parents.split(' ').filter(Boolean), author, time: time * 1000,
      // 지금 브랜치만 볼 때는 다른 브랜치 이름표(와 그 가지)를 빼고 HEAD와 태그만 남긴다.
      refs: refs.split(', ').filter((r) => r && !r.endsWith('/HEAD') && (all || r.startsWith('HEAD') || r.startsWith('tag: '))), subject: subject.replace(/\x1e$/, '') }
  }), main)
}

async function branches(root) {
  const out = await run(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname) %(symref)', 'refs/heads', 'refs/remotes'])
  const refs = out.split('\n').filter((r) => r.endsWith(' ')).map((r) => r.trim())
  const local = refs.filter((r) => r.startsWith('refs/heads/')).map((r) => r.slice(11))
  // 이미 받아 둔 브랜치는 원격 쪽을 따로 보여 주지 않는다.
  const remote = refs.filter((r) => r.startsWith('refs/remotes/')).map((r) => r.slice(13))
    .filter((r) => !local.includes(r.slice(r.indexOf('/') + 1)))
  return { local, remote }
}

async function rootOf(folder) {
  return (await run(folder, ['rev-parse', '--show-toplevel'])).replace(/\n$/, '')
}

const commitHash = (hash) => {
  if (!/^[0-9a-f]{4,64}$/.test(hash)) throw new Error('커밋이 올바르지 않습니다')
  return hash
}

// name-status -z 출력: 상태, 경로(이름 바뀜이면 옛 경로, 새 경로) 순서
function parseNameStatus(text) {
  const parts = text.split('\0').filter(Boolean)
  const files = []
  for (let i = 0; i < parts.length; i++) {
    const state = parts[i][0]
    files.push('RC'.includes(state) ? { state, from: parts[++i], path: parts[++i] } : { state, path: parts[++i] })
  }
  return files
}

const branchName = (name) => {
  if (typeof name !== 'string' || !name || name.startsWith('-')) throw new Error('브랜치 이름이 올바르지 않습니다')
  return name
}

const actions = {
  // 저장소가 아니면 null
  async load(folder, limit, all = false) {
    let root
    try {
      root = await rootOf(folder)
    } catch (err) {
      if (/not a git repository/i.test(err.message)) return null
      throw err
    }
    const status = parseStatus(await run(root, ['status', '--porcelain=v2', '--branch', '-z']))
    const [commits, list] = await Promise.all([status.empty ? [] : log(root, Number(limit) + 1, all === true), branches(root)])
    return { ...status, commits: commits.slice(0, limit), more: commits.length > limit, branches: list }
  },
  stage: async (folder, paths) => { await run(await rootOf(folder), ['add', '-A', '--', ...paths]) },
  unstage: async (folder, paths) => { await run(await rootOf(folder), ['reset', '-q', '--', ...paths]) },
  // all이면 스테이지하지 않은 변경까지 모두 넣고 커밋한다
  async commit(folder, message, all) {
    if (all) await run(await rootOf(folder), ['add', '-A'])
    await run(folder, ['commit', '-F', '-'], { input: message })
  },
  // 작업 중인 변경을 버린다. 스테이지한 내용은 남기고, 새 파일은 휴지통으로 보낸다.
  async discard(folder, paths, trash = require('./trash').trash) {
    const root = await rootOf(folder)
    const untracked = (await run(root, ['ls-files', '--others', '--exclude-standard', '--directory', '-z', '--', ...paths])).split('\0').filter(Boolean)
    const tracked = paths.filter((p) => !untracked.includes(p))
    if (tracked.length) await run(root, ['restore', '--worktree', '--', ...tracked])
    for (const file of untracked) await trash(path.join(root, file))
  },
  // 원격 소식을 받은 뒤 받을 게 있으면 풀, 보낼 게 있으면 푸시. 원격 브랜치가 없으면 올린다.
  async sync(folder) {
    const status = async () => parseStatus(await run(folder, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=no']))
    if (!(await status()).upstream) return actions.push(folder)
    await actions.fetch(folder)
    if ((await status()).behind) await actions.pull(folder)
    if ((await status()).ahead) await actions.push(folder)
  },
  // 커밋에서 바뀐 파일. 병합 커밋은 첫 부모와 비교한다.
  async commitFiles(folder, hash) {
    const root = await rootOf(folder)
    const [, parent] = (await run(root, ['rev-list', '--parents', '-n', '1', commitHash(hash)])).trim().split(' ')
    return parseNameStatus(parent
      ? await run(root, ['diff', '-M', '--name-status', '-z', parent, hash])
      : await run(root, ['diff-tree', '-r', '--root', '--no-commit-id', '--name-status', '-z', hash]))
  },
  fetch: async (folder) => { await run(folder, ['fetch', '--all'], { timeout: NETWORK_TIMEOUT }) },
  pull: async (folder) => { await run(folder, ['pull'], { timeout: NETWORK_TIMEOUT }) },
  async push(folder) {
    const { upstream } = parseStatus(await run(folder, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=no']))
    if (upstream) return void await run(folder, ['push'], { timeout: NETWORK_TIMEOUT })
    const remotes = (await run(folder, ['remote'])).split('\n').filter(Boolean)
    if (!remotes.length) throw new Error('원격 저장소가 없습니다')
    await run(folder, ['push', '-u', remotes.includes('origin') ? 'origin' : remotes[0], 'HEAD'], { timeout: NETWORK_TIMEOUT })
  },
  switchTo: async (folder, name) => { await run(folder, ['switch', branchName(name)]) },
  switchToRemote: async (folder, name) => { await run(folder, ['switch', '--track', branchName(name)]) },
  createBranch: async (folder, name) => { await run(folder, ['switch', '-c', branchName(name)]) },
}

module.exports = { actions, layoutGraph }
