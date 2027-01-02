const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Worker } = require('node:worker_threads')
const { titleOf } = require('./names')

const configDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')

// Claude Code는 cwd의 영숫자 외 문자를 모두 '-'로 바꿔 프로젝트 폴더 이름으로 쓴다.
// ponytail: 아주 긴 경로(200자 초과)는 Claude가 해시를 붙여 줄이므로 찾지 못한다. 필요해지면 접두어로 검색할 것.
const projectDirName = (cwd) => cwd.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-')

// 세션 기록(jsonl)을 읽는 부분. 일하는 중인 세션은 수십 MB라 처음 읽을 때 오래 걸리므로 워커 스레드에서 돌려,
// 그동안에도 원격 연결(ping)에 바로 답하게 한다. 워커는 파일 경로 대신 이 함수의 소스로 띄운다(Electron 패키지 안에서도 뜨게).
// 이 함수는 밖의 변수를 쓰면 안 된다.
function sessionReader() {
  const fs = require('node:fs')

  function promptText(entry) {
    if (entry.type !== 'user' || entry.isMeta) return ''
    const content = entry.message?.content
    const text = typeof content === 'string'
      ? content
      : (Array.isArray(content) ? content : []).find((c) => c.type === 'text' && !c.text.startsWith('<'))?.text ?? ''
    // '<'로 시작하면 슬래시 명령이나 시스템 알림이라 제목으로 쓰지 않는다.
    return text.startsWith('<') ? '' : text.trim().replace(/\s+/g, ' ').slice(0, 120)
  }

  // jsonl은 뒤에 덧붙기만 하므로, 지난번에 읽은 곳부터 새로 붙은 부분만 읽는다.
  // 일하는 중인 세션은 파일이 수십 MB가 되고 몇 초마다 바뀌어서, 매번 처음부터 읽으면 CPU를 다 쓴다.
  const cache = new Map() // file -> { ino, offset, rest(Buffer), state }

  function absorb(state, line) {
    if (state.cwd && state.prompt && !line.includes('"aiTitle"') && !line.includes('"customTitle"')) return
    let entry
    try { entry = JSON.parse(line) } catch { return }
    state.cwd ||= entry.cwd
    state.entrypoint ||= entry.entrypoint
    state.prompt ||= promptText(entry)
    if (entry.type === 'ai-title') state.aiTitle = entry.aiTitle
    if (entry.type === 'custom-title') state.customTitle = entry.customTitle
  }

  // 같은 파일을 동시에 읽으면 읽은 위치가 꼬이므로 파일마다 한 번에 하나씩 읽는다.
  const reading = new Map() // file -> Promise
  function cachedSession(file) {
    const next = (reading.get(file) ?? Promise.resolve()).catch(() => {}).then(() => readNew(file))
    reading.set(file, next)
    next.finally(() => { if (reading.get(file) === next) reading.delete(file) }).catch(() => {})
    return next
  }

  async function readNew(file) {
    const { mtimeMs, size, ino } = await fs.promises.stat(file)
    let entry = cache.get(file)
    if (!entry || entry.ino !== ino || size < entry.offset) entry = { ino, offset: 0, rest: Buffer.alloc(0), state: {} } // 새 파일이거나 다시 쓰였다
    if (size > entry.offset) {
      const handle = await fs.promises.open(file, 'r')
      try {
        const buffer = Buffer.alloc(1 << 20)
        while (entry.offset < size) {
          const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - entry.offset), entry.offset)
          if (!bytesRead) break
          entry.offset += bytesRead
          // 줄 단위로 자른다. 아직 다 쓰이지 않은 마지막 줄은 바이트 그대로 남겨 다음에 잇는다(한글이 중간에 잘려도 깨지지 않게).
          const data = Buffer.concat([entry.rest, buffer.subarray(0, bytesRead)])
          const end = data.lastIndexOf(10)
          entry.rest = Buffer.from(data.subarray(end + 1))
          if (end >= 0) for (const line of data.toString('utf8', 0, end).split('\n')) absorb(entry.state, line)
        }
      } finally {
        await handle.close()
      }
      // 줄바꿈 없이 끝난 마지막 줄도 온전한 JSON이면 읽는다. 잘린 줄이면 다음에 이어 붙인다.
      if (entry.rest.length) { try { const line = entry.rest.toString('utf8'); JSON.parse(line); absorb(entry.state, line); entry.rest = Buffer.alloc(0) } catch {} }
    }
    cache.set(file, entry)
    const { cwd, entrypoint, prompt, aiTitle, customTitle } = entry.state
    return { updatedAt: mtimeMs, cwd, entrypoint, customTitle, title: customTitle || aiTitle || prompt }
  }

  return cachedSession
}

let worker = null
let inline = null // 워커를 띄우지 못하면 이 스레드에서 읽는다
let nextId = 1
const waiting = new Map() // id -> { resolve, reject }
const files = new Map() // id -> file (워커가 못 뜨면 다시 읽으려고)

function readerWorker() {
  if (worker || inline) return worker
  try {
    worker = new Worker(`
      const { parentPort } = require('node:worker_threads')
      const read = (${sessionReader})()
      parentPort.on('message', ({ id, file }) => read(file).then(
        (session) => parentPort.postMessage({ id, session }),
        (err) => parentPort.postMessage({ id, error: { message: err.message, code: err.code } })))
    `, { eval: true })
  } catch {
    inline = sessionReader()
    return null
  }
  worker.unref() // 기다리는 요청이 없으면 프로세스 종료를 막지 않는다
  let answered = false
  worker.on('message', ({ id, session, error }) => {
    answered = true
    const call = waiting.get(id)
    waiting.delete(id)
    files.delete(id)
    if (!waiting.size) self.unref()
    if (error) call?.reject(Object.assign(new Error(error.message), { code: error.code }))
    else call?.resolve(session)
  })
  const self = worker
  let over = false
  const gone = (err) => { // error 뒤에 exit도 오므로 한 번만 처리한다
    if (over) return
    over = true
    if (worker === self) worker = null // 다음 요청 때 새로 띄운다
    const calls = [...waiting.entries()]
    waiting.clear()
    const lost = new Map(files)
    files.clear()
    if (!answered) {
      // 한 번도 답하지 못하고 죽었으면 이 환경에서는 워커가 안 뜨는 것이다. 이 스레드에서 읽는다.
      inline = sessionReader()
      for (const [id, call] of calls) inline(lost.get(id)).then(call.resolve, call.reject)
      return
    }
    for (const [, call] of calls) call.reject(err instanceof Error ? err : new Error('세션 기록을 읽는 워커가 멈췄습니다'))
  }
  worker.on('error', gone)
  worker.on('exit', gone)
  return worker
}

function cachedSession(file) {
  const reader = readerWorker()
  if (!reader) return inline(file)
  return new Promise((resolve, reject) => {
    const id = nextId++
    waiting.set(id, { resolve, reject })
    files.set(id, file)
    reader.ref()
    reader.postMessage({ id, file })
  })
}

async function listSessions(folder, ownNames = {}) {
  const cwd = folder.normalize('NFC')
  const dir = path.join(configDir(), 'projects', projectDirName(cwd))
  let names
  try {
    names = (await fs.promises.readdir(dir)).filter((n) => n.endsWith('.jsonl'))
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
  const sessions = await Promise.all(names.map(async (name) => {
    const file = path.join(dir, name)
    try {
      const id = name.slice(0, -'.jsonl'.length)
      const session = await cachedSession(file)
      return { ...session, id, title: titleOf(ownNames, id, session) }
    } catch (err) {
      if (err.code === 'ENOENT') return null // 목록을 읽는 사이 삭제됨
      throw err
    }
  }))
  // 한글 폴더 이름은 모두 '-'가 되어 서로 겹칠 수 있으므로 실제 cwd로 한 번 더 거른다.
  // sdk-cli는 `claude -p` 같은 일회성 자동 호출이라 대화 목록에서 뺀다.
  return sessions
    .filter((s) => s?.title && s.entrypoint !== 'sdk-cli' && s.cwd?.normalize('NFC') === cwd)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
}

// 아직 대화가 없는 세션이면 null
async function findSession({ id, cwd }) {
  try {
    const session = await cachedSession(path.join(configDir(), 'projects', projectDirName(cwd), `${id}.jsonl`))
    return session.cwd ? session : null
  } catch {
    return null
  }
}

// pid -> 부모 pid (get만 쓴다). Linux는 /proc에서 바로 읽는다. 다른 곳은 ps를 부르되, 자주 불리므로 잠깐 기억해 둔다.
// ps는 동기로 부르므로, 컴퓨터가 바쁠 때 매번 부르면 그동안 원격 연결 전체가 멈춘다.
let psCache = { at: 0, parents: null }
function processParents() {
  if (process.platform === 'linux') {
    // 필요한 프로세스만 거슬러 올라가며 읽는다(모든 프로세스를 훑으면 바쁜 컴퓨터에서 수십 ms가 걸린다).
    const memo = new Map()
    return {
      get(pid) {
        if (!memo.has(pid)) {
          let ppid
          try {
            const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
            // pid (comm) state ppid ... comm에 괄호나 공백이 들어갈 수 있어 마지막 ')' 뒤를 자른다
            ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
          } catch {} // 끝난 프로세스
          memo.set(pid, ppid)
        }
        return memo.get(pid)
      },
    }
  }
  if (Date.now() - psCache.at > 2000) {
    psCache = { at: Date.now(), parents: new Map(execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
      .trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number))) }
  }
  return psCache.parents
}

// 실행 중인 Claude는 sessions/<pid>.json에 현재 세션을 적어 둔다(/clear나 /resume 뒤에도 갱신된다).
// 부모 프로세스를 거슬러 올라가 어느 터미널에서 돌고 있는지 찾는다. 결과: 터미널 pid -> { id, cwd }
function liveSessions(terminalPids) {
  const found = new Map()
  let names, parents
  try {
    names = fs.readdirSync(path.join(configDir(), 'sessions')).filter((n) => /^\d+\.json$/.test(n))
    parents = processParents()
  } catch {
    return found // Claude를 쓴 적이 없거나 ps가 없는 환경
  }
  for (const name of names) {
    let entry
    try { entry = JSON.parse(fs.readFileSync(path.join(configDir(), 'sessions', name), 'utf8')) } catch { continue }
    if (entry.kind !== 'interactive' || !entry.sessionId || !entry.cwd) continue
    let depth = 0
    let pid = entry.pid
    while (pid > 1 && !terminalPids.includes(pid)) { pid = parents.get(pid); depth++ }
    // Claude 안에서 또 Claude를 띄웠다면 터미널에 가까운 쪽이 화면에 보이는 세션이다.
    if (pid > 1 && depth < (found.get(pid)?.depth ?? Infinity)) found.set(pid, { id: entry.sessionId, cwd: entry.cwd, depth })
  }
  return new Map([...found].map(([pid, { id, cwd }]) => [pid, { id, cwd }]))
}

// 대화 기록 파일
const transcriptFile = (cwd, id) => path.join(configDir(), 'projects', projectDirName(cwd), `${id}.jsonl`)

// 이 폴더에서 시작한 Claude 대화인가
const sessionStartedIn = (cwd, id) => /^[\w-]+$/.test(String(id)) && fs.existsSync(transcriptFile(cwd, id))

// 대화 기록을 from 바이트부터 최대 limit만큼 읽는다. 다른 컴퓨터가 기록을 조금씩 따라 받아 보관할 때 쓴다.
async function readTranscript(cwd, id, from = 0, limit = 4 << 20) {
  if (!/^[\w-]+$/.test(String(id))) throw new Error('잘못된 세션 ID입니다')
  let handle
  try {
    handle = await fs.promises.open(transcriptFile(cwd, id), 'r')
  } catch (err) {
    if (err.code === 'ENOENT') return { size: 0, data: '' }
    throw err
  }
  try {
    const { size } = await handle.stat()
    const start = Math.max(0, Math.min(Number(from) || 0, size))
    const buffer = Buffer.alloc(Math.min(limit, size - start))
    await handle.read(buffer, 0, buffer.length, start)
    return { size, from: start, data: buffer.toString('base64') }
  } finally {
    await handle.close()
  }
}

module.exports = { listSessions, findSession, liveSessions, sessionStartedIn, transcriptFile, readTranscript }
