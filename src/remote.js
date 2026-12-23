// 원격 서버(휴대폰 웹앱, 다른 컴퓨터의 Miller Code). 이 컴퓨터 안(127.0.0.1)에서만 받고, `tailscale serve`가 tailnet에 https로 내보낸다.
// 인증은 Tailscale에 맡긴다: tailscale serve가 붙여 주는 사용자 헤더가 이 컴퓨터 주인일 때만 받는다.
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const zlib = require('node:zlib')
const { WebSocketServer } = require('ws')

const PORT = Number(process.env.MILLER_CODE_PORT) || 6780 // 한 맥에서 둘을 띄울 때(테스트 등) 바꾼다
const WEB_DIR = path.join(__dirname, '../mobile/dist')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2' }
const TAILSCALE = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/usr/bin/tailscale', '/usr/sbin/tailscale']
const onPath = () => (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, 'tailscale'))

function tailscale(...args) {
  const bin = [...TAILSCALE, ...onPath()].find((file) => fs.existsSync(file))
  if (!bin) return Promise.reject(new Error('Tailscale이 설치되어 있지 않습니다'))
  return new Promise((done, fail) => execFile(bin, args, { timeout: 5000 }, (err, out) => (err ? fail(new Error('Tailscale에 연결하지 못했습니다')) : done(out))))
}

// 이 컴퓨터의 주인(로그인)과 tailnet 주소, tailscale serve가 이 서버를 내보내고 있는지
async function tailnet() {
  const status = JSON.parse(await tailscale('status', '--json'))
  const host = status.Self.DNSName.replace(/\.$/, '')
  const served = await tailscale('serve', 'status', '--json').then((out) => out.includes(`127.0.0.1:${PORT}`), () => false)
  return { login: status.User[status.Self.UserID]?.LoginName, host, served }
}

function serveFile(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  const wanted = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '')
  let file = path.join(WEB_DIR, wanted)
  if (!file.startsWith(WEB_DIR) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) file = path.join(WEB_DIR, 'index.html') // 화면 주소는 모두 웹앱이 처리한다
  fs.readFile(file, (err, body) => {
    if (err) return res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('웹앱이 빌드되지 않았습니다 (npm run build:mobile)')
    // 휴대폰은 tailnet 중계를 거칠 수 있어 느리다. 압축하고, 이름에 해시가 붙은 파일은 다시 받지 않게 한다.
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '') && /\.(js|css|html|json|svg)$/.test(file)
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': file.endsWith('index.html') ? 'no-cache' : file.includes(`${path.sep}_expo${path.sep}`) ? 'max-age=31536000, immutable' : 'max-age=3600',
      ...(gzip && { 'content-encoding': 'gzip' }),
      vary: 'accept-encoding',
    })
    res.end(req.method === 'HEAD' ? undefined : gzip ? gzipped(file, body) : body)
  })
}
// ponytail: 압축본은 파일 수만큼 메모리에 둔다. 웹앱을 다시 빌드하면 수정 시각이 바뀌어 새로 만든다.
const zipCache = new Map()
function gzipped(file, body) {
  const key = `${file}:${fs.statSync(file).mtimeMs}`
  if (!zipCache.has(key)) zipCache.set(key, zlib.gzipSync(body, { level: 9 }))
  return zipCache.get(key)
}

// 같은 tailnet의 다른 컴퓨터가 내려준 웹앱이면 받는다(휴대폰 웹앱이 여러 컴퓨터에 붙는다).
// 다른 사이트의 페이지가 휴대폰 브라우저에서 몰래 접속하지 못하게, 브라우저면 tailnet 주소에서 연 페이지만 받는다.
function sameTailnet(origin, host) {
  const suffix = host.slice(host.indexOf('.'))
  try {
    const url = new URL(origin)
    return url.protocol === 'https:' && !url.port && (url.hostname === host || (url.hostname.endsWith(suffix) && !url.hostname.slice(0, -suffix.length).includes('.')))
  } catch {
    return false
  }
}

const readTcpTables = () => process.platform === 'linux' ? ['/proc/net/tcp', '/proc/net/tcp6'].map((file) => { try { return fs.readFileSync(file, 'utf8') } catch { return '' } }) : null
// 127.0.0.1로 들어온 연결을 연 프로세스의 uid. 표에 없으면 null, Linux가 아니라 알 수 없으면 undefined.
// 이 컴퓨터의 다른 사용자가 tailscale serve 대신 직접 붙어 사용자 헤더를 지어내지 못하게 한다.
function peerUid(socket, tables = readTcpTables()) {
  if (!tables) return undefined
  const hex = (port) => port.toString(16).toUpperCase().padStart(4, '0')
  const local = `:${hex(socket.remotePort)}`, remote = `:${hex(socket.localPort)}`
  for (const line of tables.join('\n').split('\n')) {
    const cols = line.trim().split(/\s+/)
    if (cols[1]?.endsWith(local) && cols[2]?.endsWith(remote)) return Number(cols[7])
  }
  return null
}
// tailscaled(root)이나 이 컴퓨터 주인의 프로세스만 믿는다.
const trustedUid = (uid) => uid === undefined || uid === 0 || uid === process.getuid?.()

// call(method, params, client)는 원격 메서드를 실행한다. client.push로 그 기기에만 알림을 보낸다.
// opened(client)와 closed(client)는 기기가 붙고 끊길 때 불린다. client.id는 연결마다 다르다.
async function startRemote(call, { opened = () => {}, closed = () => {} } = {}) {
  const net = await tailnet()
  if (!net.login) throw new Error('Tailscale에 로그인되어 있지 않습니다')
  const allowed = (req) => trustedUid(peerUid(req.socket)) && req.headers['tailscale-user-login'] === net.login && (!req.headers.origin || sameTailnet(req.headers.origin, net.host))
  const server = http.createServer((req, res) => (allowed(req) ? serveFile(req, res) : res.writeHead(403).end()))
  const sockets = new WebSocketServer({ server, path: '/ws', maxPayload: 32 << 20, verifyClient: ({ req }) => allowed(req) })
  sockets.on('connection', (socket) => {
    const client = { id: `remote-${crypto.randomUUID()}`, push: (message) => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message)) } }
    opened(client)
    socket.on('close', () => closed(client))
    socket.on('message', async (data) => {
      let message
      try { message = JSON.parse(data) } catch { return }
      const reply = (body) => { if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ id: message.id, ...body })) }
      try {
        reply({ result: (await call(String(message.method), Array.isArray(message.params) ? message.params : [], client)) ?? null })
      } catch (err) {
        reply({ error: err.message })
      }
    })
  })
  await new Promise((done, fail) => server.once('error', (err) => fail(err.code === 'EADDRINUSE' ? new Error(`포트 ${PORT}을 다른 프로그램이 쓰고 있습니다`) : err)).listen(PORT, '127.0.0.1', done))
  return {
    url: `https://${net.host}`,
    served: net.served,
    close: () => { for (const socket of sockets.clients) socket.terminate(); sockets.close(); server.close() },
  }
}

// 같은 tailnet의 다른 기기들. 원격 작업 공간을 추가할 때 고른다.
async function peers() {
  const status = JSON.parse(await tailscale('status', '--json'))
  const me = status.Self?.UserID
  return Object.values(status.Peer ?? {})
    .filter((p) => p.UserID === me && p.DNSName)
    .map((p) => ({ name: p.HostName, host: p.DNSName.replace(/\.$/, ''), online: !!p.Online, os: p.OS }))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
}

module.exports = { PORT, startRemote, sameTailnet, peers, peerUid }
