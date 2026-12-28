// 터미널 호스트: 터미널을 앱 밖의 별도 프로세스가 들고 있어, 앱을 다시 켜도 안에서 돌던 Claude가 이어서 돈다.
// 앱(main.js)이 Electron을 node로 실행해 띄우고, 유닉스 소켓으로 줄 단위 JSON을 주고받는다.
// 터미널도 연결된 앱도 없으면 스스로 끝난다.
// ponytail: 이 파일이 바뀌어도 이미 떠 있는 호스트는 옛 코드로 돈다. 반영하려면 앱을 완전히 끝내(⌘Q) 터미널을 모두 닫아야 한다.
const fs = require('node:fs')
const net = require('node:net')
const pty = require('node-pty')

const socketPath = process.argv[2]
const pipe = socketPath.startsWith('\\\\')
const removeSocket = () => { if (!pipe) fs.rmSync(socketPath, { force: true }) }
const BUFFER = 1024 * 1024 // 다시 붙을 때 화면을 되살릴 최근 출력
const terminals = new Map() // id -> { pty, buffer, meta }
const clients = new Set()

const sendAll = (message) => {
  const line = `${JSON.stringify(message)}\n`
  for (const client of clients) client.write(line)
}

function quitIfIdle() {
  if (terminals.size || clients.size) return
  server.close()
  removeSocket()
  process.exit(0)
}

const actions = {
  create({ id, file, args, cwd, env, meta }) {
    if (!Number.isSafeInteger(id) || terminals.has(id)) throw new Error('터미널 번호가 올바르지 않습니다')
    const term = pty.spawn(file, args, { name: 'xterm-256color', cwd, env, cols: 80, rows: 24 })
    const entry = { pty: term, buffer: '', meta: meta ?? {} }
    terminals.set(id, entry)
    term.onData((data) => {
      entry.buffer += data
      if (entry.buffer.length > BUFFER) entry.buffer = entry.buffer.slice(-BUFFER)
      sendAll({ type: 'data', id, data })
    })
    term.onExit(() => {
      terminals.delete(id)
      sendAll({ type: 'exit', id })
      quitIfIdle()
    })
    return { id, pid: term.pid }
  },
  list: () => [...terminals].map(([id, t]) => ({ id, pid: t.pty.pid, meta: t.meta })),
  // 출력을 받던 크기로 써야 줄바꿈이 맞는다.
  replay({ id }) {
    const t = terminals.get(id)
    return t ? { data: t.buffer, cols: t.pty.cols, rows: t.pty.rows } : null
  },
  write({ id, data }) { terminals.get(id)?.pty.write(data) },
  resize({ id, cols, rows }) {
    try { terminals.get(id)?.pty.resize(cols, rows) } catch {} // 막 끝난 터미널
  },
  kill({ id, signal }) {
    try { terminals.get(id)?.pty.kill(signal) } catch {}
  },
}

const server = net.createServer((client) => {
  clients.add(client)
  let rest = ''
  client.setEncoding('utf8')
  client.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    for (const line of lines) {
      let message
      try { message = JSON.parse(line) } catch { continue }
      const action = Object.hasOwn(actions, message.type) ? actions[message.type] : null
      let reply
      try {
        reply = { result: action ? action(message) : undefined, ...(action ? {} : { error: '알 수 없는 요청' }) }
      } catch (err) {
        reply = { error: err.message }
      }
      if (message.req !== undefined) client.write(`${JSON.stringify({ type: 'reply', req: message.req, ...reply })}\n`)
    }
  })
  const drop = () => { clients.delete(client); quitIfIdle() }
  client.on('close', drop)
  client.on('error', drop)
})

removeSocket() // 앱이 연결에 실패해야 호스트를 띄우므로 남은 파일은 죽은 호스트의 것이다
// 윈도우의 이름 있는 파이프(\\.\pipe\…)는 파일이 아니라 지우거나 권한을 바꿀 것이 없다. 파이프는 만든 사용자만 기본으로 쓸 수 있다.
server.listen(socketPath, () => { if (!pipe) fs.chmodSync(socketPath, 0o600) })
setTimeout(quitIfIdle, 10000) // 띄운 앱이 붙지 못하고 죽었으면 혼자 남지 않는다
