const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
const { titleOf } = require('./names')

const configDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')

// Claude Code는 cwd의 영숫자 외 문자를 모두 '-'로 바꿔 프로젝트 폴더 이름으로 쓴다.
// ponytail: 아주 긴 경로(200자 초과)는 Claude가 해시를 붙여 줄이므로 찾지 못한다. 필요해지면 접두어로 검색할 것.
const projectDirName = (cwd) => cwd.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-')

function promptText(entry) {
  if (entry.type !== 'user' || entry.isMeta) return ''
  const content = entry.message?.content
  const text = typeof content === 'string'
    ? content
    : (Array.isArray(content) ? content : []).find((c) => c.type === 'text' && !c.text.startsWith('<'))?.text ?? ''
  // '<'로 시작하면 슬래시 명령이나 시스템 알림이라 제목으로 쓰지 않는다.
  return text.startsWith('<') ? '' : text.trim().replace(/\s+/g, ' ').slice(0, 120)
}

async function readSession(file) {
  let cwd, entrypoint, prompt, aiTitle, customTitle
  for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    if (cwd && prompt && !line.includes('"aiTitle"') && !line.includes('"customTitle"')) continue
    let entry
    try { entry = JSON.parse(line) } catch { continue } // 기록 중이라 잘린 마지막 줄
    cwd ||= entry.cwd
    entrypoint ||= entry.entrypoint
    prompt ||= promptText(entry)
    if (entry.type === 'ai-title') aiTitle = entry.aiTitle
    if (entry.type === 'custom-title') customTitle = entry.customTitle
  }
  return { cwd, entrypoint, customTitle, title: customTitle || aiTitle || prompt }
}

const cache = new Map() // file -> { key, session }

async function cachedSession(file) {
  const { mtimeMs, size } = await fs.promises.stat(file)
  const key = `${mtimeMs}:${size}`
  if (cache.get(file)?.key !== key) cache.set(file, { key, session: await readSession(file) })
  return { updatedAt: mtimeMs, ...cache.get(file).session }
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

// 실행 중인 Claude는 sessions/<pid>.json에 현재 세션을 적어 둔다(/clear나 /resume 뒤에도 갱신된다).
// 부모 프로세스를 거슬러 올라가 어느 터미널에서 돌고 있는지 찾는다. 결과: 터미널 pid -> { id, cwd }
function liveSessions(terminalPids) {
  const found = new Map()
  let names, parents
  try {
    names = fs.readdirSync(path.join(configDir(), 'sessions')).filter((n) => /^\d+\.json$/.test(n))
    parents = new Map(execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
      .trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number)))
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
