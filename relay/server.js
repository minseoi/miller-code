#!/usr/bin/env node
// Miller Code 릴레이: Tailscale 없는 기기가 집 서버에 붙도록 둘을 이어 주는 서버. 내 VPS 하나에 혼자 쓴다.
// Orca의 릴레이(stablyai/orca cloud/apps/relay)와 같은 길을 따르되, 계정·셀·임대 같은 운영 장치는 뺐다.
//
//   호스트 ─ /v1/host/control ──── (늘 열어 둔다. 신호만 오간다)
//   기기  ─ /v1/connect/<호스트ID>   ← 기기가 붙으면 릴레이가 호스트에 conn-open을 보낸다
//   호스트 ─ /v1/host/data/<연결ID>  ← 호스트가 연결마다 새로 붙고, 릴레이는 둘을 1:1로 잇는다
//
// 잇고 난 뒤에는 프레임을 그대로 넘길 뿐 읽지 않는다. 내용은 기기와 호스트가 종단 간 암호화한다(shared/e2ee.js).
// 기기는 호스트가 알려 준 토큰(의 해시)이 있어야 붙는다. 토큰 목록은 호스트가 붙을 때마다 다시 보내므로 저장하지 않는다.
// 호스트로 붙으려면 MILLER_RELAY_SECRET을 알아야 하고, 호스트 ID의 키를 가졌는지 증명해야 한다.
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const nacl = require('tweetnacl')
const { WebSocketServer } = require('ws')

const PORT = Number(process.env.PORT) || 8080
const BIND = process.env.MILLER_RELAY_BIND || undefined // 127.0.0.1이면 이 컴퓨터 안에서만 받는다(tailscale funnel 뒤에 둘 때). 비우면 모든 주소(Docker)
const DATA_DIR = process.env.MILLER_RELAY_DATA || path.join(__dirname, 'data')
const SECRET_FILE = path.join(DATA_DIR, 'secret')
const DOMAIN = process.env.MILLER_RELAY_DOMAIN
const MAX_PAYLOAD = 64 << 20
const ATTACH_TIMEOUT = 10000 // 호스트가 데이터 연결을 여는 시간
const FIRST_FRAME_TIMEOUT = 5000
const MAX_CONNECTIONS = 16 // 호스트 하나에 붙는 기기 연결
const HIGH_WATER = 4 << 20, LOW_WATER = 1 << 20 // 받는 쪽이 밀리면 보내는 쪽을 잠시 멈춘다

// 비밀값: MILLER_RELAY_SECRET을 정했으면 그것을, 아니면 처음 켤 때 만들어 데이터 폴더에 둔다.
function loadSecret() {
  const given = process.env.MILLER_RELAY_SECRET?.trim()
  if (given) {
    if (given.length < 16) { console.error('MILLER_RELAY_SECRET은 16자 이상이어야 합니다. 비워 두면 릴레이가 만듭니다.'); process.exit(1) }
    return { secret: given, created: false }
  }
  try { return { secret: fs.readFileSync(SECRET_FILE, 'utf8').trim(), created: false } } catch {}
  const secret = crypto.randomBytes(32).toString('base64url')
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
  fs.writeFileSync(SECRET_FILE, `${secret}\n`, { mode: 0o600, flag: 'wx' })
  return { secret, created: true }
}
const { secret: SECRET, created } = loadSecret()

const setupText = () => `릴레이 주소: ${DOMAIN ? `https://${DOMAIN}` : '(이 릴레이의 https 주소)'}
비밀값:      ${SECRET}

컴퓨터의 Miller Code 설정 › 원격 › 릴레이에 두 값을 넣으세요. 헤드리스 서버는 miller-server relay <주소>.
다시 보려면: docker compose exec relay node server.js secret`

// node server.js secret: 비밀값과 주소를 보여 주고 끝낸다
if (process.argv[2] === 'secret') { console.log(setupText()); process.exit(0) }
// 로그는 남아서 어디 붙여 넣기 쉬우니 비밀값은 찍지 않는다. 볼 때는 위 secret 명령으로 터미널에만 보여 준다.
if (created) console.log('새 비밀값을 만들었습니다. 보려면: docker compose exec relay node server.js secret')

const base64url = (buf) => Buffer.from(buf).toString('base64url')
const hostIdOf = (publicKey) => base64url(crypto.createHash('sha512').update(publicKey).digest()).slice(0, 16)
const tokenHash = (token) => base64url(crypto.createHash('sha512').update(String(token)).digest().subarray(0, 32))
const sameBytes = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b)
const log = (...args) => console.log(new Date().toISOString(), ...args)
const send = (socket, message) => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message)) }

const hosts = new Map() // 호스트 ID → { control, tokens: Set, conns: Map<연결ID, { device, ticket, timer, token }> }

// 첫 프레임(JSON)을 기다린다. 늦거나 잘못되면 끊는다.
function firstFrame(socket) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { socket.close(4408, '첫 메시지가 없습니다'); resolve(null) }, FIRST_FRAME_TIMEOUT)
    socket.once('message', (data) => {
      clearTimeout(timer)
      try { resolve(JSON.parse(data)) } catch { socket.close(4400, '잘못된 메시지입니다'); resolve(null) }
    })
  })
}

// 두 연결을 잇는다. 한쪽이 끊기면 다른 쪽도 끊는다.
function splice(a, b) {
  const forward = (from, to) => {
    from.on('message', (data, binary) => {
      if (to.readyState !== to.OPEN) return
      to.send(data, { binary })
      if (to.bufferedAmount > HIGH_WATER && !from.isPaused) {
        from.pause()
        const timer = setInterval(() => {
          if (to.readyState !== to.OPEN || to.bufferedAmount < LOW_WATER) { clearInterval(timer); from.resume() }
        }, 50)
      }
    })
    from.on('close', () => to.close(4408, '상대가 끊었습니다'))
  }
  forward(a, b)
  forward(b, a)
}

// 끊긴 연결은 정리한다. 15초마다 확인하고 답이 없으면 끊는다.
function keepAlive(socket) {
  socket.alive = true
  socket.on('pong', () => { socket.alive = true })
}
setInterval(() => {
  for (const server of [controls, devices, datas]) {
    for (const socket of server.clients) {
      if (!socket.alive) { socket.terminate(); continue }
      socket.alive = false
      socket.ping()
    }
  }
}, 15000).unref()

// ── 호스트 제어 연결 ──
const controls = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 })
controls.on('connection', async (socket) => {
  keepAlive(socket)
  const hello = await firstFrame(socket)
  if (!hello) return
  let key
  try { key = Buffer.from(String(hello.hostKey), 'base64') } catch {}
  if (hello.type !== 'host-hello' || key?.length !== 32) return socket.close(4400, '잘못된 인사입니다')
  // 호스트 키를 가졌는지: 그 키로만 열리는 상자에 비밀을 담아 보내고 되돌려 받는다.
  const challenge = crypto.randomBytes(32), nonce = crypto.randomBytes(24), ephemeral = nacl.box.keyPair()
  send(socket, { type: 'host-challenge', ephemeralKey: base64url(ephemeral.publicKey), nonce: base64url(nonce), box: base64url(nacl.box(challenge, nonce, key, ephemeral.secretKey)) })
  const proof = await firstFrame(socket)
  if (!proof) return
  if (proof.type !== 'host-proof' || !sameBytes(Buffer.from(String(proof.secret), 'base64url'), challenge)) return socket.close(4401, '호스트 키를 증명하지 못했습니다')

  const hostId = hostIdOf(key)
  const old = hosts.get(hostId)
  if (old) { old.control.close(4409, '같은 호스트가 다시 붙었습니다'); for (const id of old.conns.keys()) dropConn(old, id) }
  const host = { control: socket, tokens: new Set(), conns: new Map() }
  hosts.set(hostId, host)
  log('호스트 붙음', hostId)
  send(socket, { type: 'host-hello-ack', hostId })

  socket.on('message', (data) => {
    let message
    try { message = JSON.parse(data) } catch { return }
    if (message.type === 'tokens' && Array.isArray(message.hashes)) {
      host.tokens = new Set(message.hashes.map(String)) // 새로 붙을 때 확인한다. 이미 붙은 연결(쓰고 난 연결 코드 등)은 그대로 둔다
    } else if (message.type === 'revoke' && Array.isArray(message.hashes)) {
      // 연결을 끊은 기기는 지금 붙어 있는 연결도 닫는다.
      const revoked = new Set(message.hashes.map(String))
      for (const [id, conn] of host.conns) if (revoked.has(conn.token)) dropConn(host, id, 4401, '연결이 해제된 기기입니다')
    }
  })
  socket.on('close', () => {
    if (hosts.get(hostId) !== host) return
    hosts.delete(hostId)
    for (const id of host.conns.keys()) dropConn(host, id, 4404, '호스트가 오프라인입니다')
    log('호스트 끊김', hostId)
  })
})

function dropConn(host, id, code = 4408, reason = '연결이 끊겼습니다') {
  const conn = host.conns.get(id)
  if (!conn) return
  host.conns.delete(id)
  clearTimeout(conn.timer)
  conn.device.close(code, reason)
  conn.data?.close(code, reason)
}

// ── 기기 연결 ──
const devices = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })
devices.on('connection', async (socket, _req, hostId) => {
  keepAlive(socket)
  const auth = await firstFrame(socket)
  if (!auth) return
  const host = hosts.get(hostId)
  if (auth.type !== 'relay-auth') return socket.close(4400, '잘못된 인사입니다')
  if (!host) return socket.close(4404, '호스트가 오프라인입니다')
  const token = tokenHash(auth.token)
  if (!host.tokens.has(token)) return socket.close(4401, '등록되지 않은 기기입니다')
  if (host.conns.size >= MAX_CONNECTIONS) return socket.close(4429, '연결이 너무 많습니다')
  const id = base64url(crypto.randomBytes(16)), ticket = crypto.randomBytes(32)
  const conn = { device: socket, ticket, token, timer: setTimeout(() => dropConn(host, id, 4408, '호스트가 응답하지 않습니다'), ATTACH_TIMEOUT) }
  host.conns.set(id, conn)
  socket.on('close', () => { if (host.conns.get(id) === conn) dropConn(host, id) })
  send(host.control, { type: 'conn-open', connId: id, ticket: base64url(ticket) })
})

// ── 호스트 데이터 연결 ──
const datas = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD })
datas.on('connection', async (socket, _req, connId) => {
  keepAlive(socket)
  const auth = await firstFrame(socket)
  if (!auth) return
  const host = [...hosts.values()].find((h) => h.conns.has(connId))
  const conn = host?.conns.get(connId)
  let ticket
  try { ticket = Buffer.from(String(auth.ticket), 'base64url') } catch {}
  if (auth.type !== 'host-data-auth' || !conn || conn.data || !ticket || !sameBytes(ticket, conn.ticket)) return socket.close(4401, '잘못된 연결입니다')
  clearTimeout(conn.timer)
  conn.data = socket
  splice(conn.device, socket)
  send(conn.device, { type: 'relay-hello', ok: true })
})

// ── HTTP: 상태 확인만. 휴대폰 웹앱은 GitHub Pages에서 받는다 ──
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://relay')
  if (url.pathname === '/health') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Miller Code 릴레이')
})

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://relay')
  let match
  if (url.pathname === '/v1/host/control') {
    const given = Buffer.from(String(req.headers.authorization ?? '').replace(/^Bearer /, ''))
    if (!sameBytes(given, Buffer.from(SECRET))) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return }
    controls.handleUpgrade(req, socket, head, (ws) => controls.emit('connection', ws, req))
  } else if ((match = /^\/v1\/connect\/([\w-]{16})$/.exec(url.pathname))) {
    devices.handleUpgrade(req, socket, head, (ws) => devices.emit('connection', ws, req, match[1]))
  } else if ((match = /^\/v1\/host\/data\/([\w-]{22})$/.exec(url.pathname))) {
    datas.handleUpgrade(req, socket, head, (ws) => datas.emit('connection', ws, req, match[1]))
  } else {
    socket.end('HTTP/1.1 404 Not Found\r\n\r\n')
  }
})

server.listen(PORT, BIND, () => log(`Miller Code 릴레이가 ${BIND ?? '*'}:${PORT}에서 기다립니다`))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0))
