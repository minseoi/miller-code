// 터미널 호스트(pty-host.js)에 붙는 쪽. 호스트가 없으면 띄우고, 요청과 답을 번호로 짝짓는다.
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

const connect = (socketPath) => new Promise((resolve, reject) => {
  const socket = net.connect(socketPath)
  socket.once('connect', () => { socket.off('error', reject); resolve(socket) })
  socket.once('error', reject)
})

// onMessage는 호스트가 먼저 보내는 data/exit, onClose는 호스트와 연결이 끊겼을 때 부른다.
// nodePath는 호스트를 돌릴 node. 데스크톱 앱이면 Electron 자신을 node로 쓴다.
async function startHost(socketPath, logFile, { onMessage, onClose }, nodePath = process.execPath) {
  let socket
  try {
    socket = await connect(socketPath)
  } catch {
    const log = fs.openSync(logFile, 'a')
    // Electron을 node로 실행해야 Electron용으로 빌드된 node-pty를 그대로 쓸 수 있다.
    spawn(nodePath, [path.join(__dirname, 'pty-host.js'), socketPath], {
      detached: true, stdio: ['ignore', log, log], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    }).unref()
    fs.closeSync(log)
    for (let tries = 0; !socket; tries++) {
      await new Promise((done) => setTimeout(done, 50))
      socket = await connect(socketPath).catch((err) => { if (tries > 100) throw err })
    }
  }
  const pending = new Map()
  let nextReq = 1
  let rest = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    for (const line of lines) {
      const message = JSON.parse(line)
      if (message.type !== 'reply') { onMessage(message); continue }
      const call = pending.get(message.req)
      pending.delete(message.req)
      if (message.error) call?.reject(new Error(message.error))
      else call?.resolve(message.result)
    }
  })
  socket.on('error', () => {})
  socket.on('close', () => {
    for (const call of pending.values()) call.reject(new Error('터미널 호스트와 연결이 끊겼습니다'))
    pending.clear()
    onClose()
  })
  return {
    call: (type, payload = {}) => new Promise((resolve, reject) => {
      const req = nextReq++
      pending.set(req, { resolve, reject })
      socket.write(`${JSON.stringify({ type, req, ...payload })}\n`)
    }),
    send: (type, payload = {}) => { if (!socket.destroyed) socket.write(`${JSON.stringify({ type, ...payload })}\n`) },
    close: () => socket.end(),
  }
}

module.exports = { startHost }
