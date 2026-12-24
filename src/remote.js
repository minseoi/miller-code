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
// GitHub Pages에 올린 휴대폰 웹앱. 포크해서 다른 곳에 올렸으면 MILLER_CODE_WEB_ORIGINS(쉼표로 여럿)에 적는다.
const WEB_APPS = (process.env.MILLER_CODE_WEB_ORIGINS || 'https://minseoi.github.io').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2' }
const TAILSCALE = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/usr/bin/tailscale', '/usr/sbin/tailscale']
const onPath = () => (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, 'tailscale'))

function tailscale(...args) {
  const bin = [...TAILSCALE, ...onPath()].find((file) => fs.existsSync(file))
  if (!bin) return Promise.reject(new Error('Tailscale이 설치되어 있지 않습니다'))
  return new Promise((done, fail) => execFile(bin, args, { timeout: 5000 }, (err, out) => (err ? fail(new Error('Tailscale에 연결하지 못했습니다')) : done(out))))
}

// 이 컴퓨터의 주인(로그인)과 tailnet 주소, tailscale serve 설정.
// serve가 이 서버(127.0.0.1:PORT)를 어느 https 포트로 내보내는지, 그 포트가 Funnel(인터넷 공개)인지,
// 다른 서비스가 쓰고 있는 https 포트는 무엇인지 본다.
async function tailnet() {
  const status = JSON.parse(await tailscale('status', '--json'))
  const host = status.Self.DNSName.replace(/\.$/, '')
  const serve = await tailscale('serve', 'status', '--json').then((out) => JSON.parse(out || '{}'), () => ({}))
  const ours = new RegExp(`^https?://(127\\.0\\.0\\.1|localhost):${PORT}(/|$)`)
  let port = null, funnel = false
  const taken = []
  for (const [key, web] of Object.entries(serve?.Web ?? {})) {
    const at = key.lastIndexOf(':')
    if (key.slice(0, at) !== host) continue
    const httpsPort = Number(key.slice(at + 1))
    if (Object.values(web?.Handlers ?? {}).some((h) => ours.test(h?.Proxy ?? ''))) {
      port = httpsPort
      funnel = !!serve.AllowFunnel?.[key]
    } else taken.push(httpsPort)
  }
  return { login: status.User[status.Self.UserID]?.LoginName, host, port, funnel, taken }
}

// tailnet에 여는 명령. 443은 포트를 적지 않아도 된다.
const serveCommand = (httpsPort) => (httpsPort === 443 ? `tailscale serve --bg ${PORT}` : `tailscale serve --bg --https ${httpsPort} ${PORT}`)

function serveFile(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  // 웹앱이 자기를 내려준 곳이 이 컴퓨터인지(GitHub Pages가 아닌지) 알아보는 곳
  if (req.url === '/miller-host.json') return res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' }).end(JSON.stringify({ host: true }))
  const wanted = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '')
  let file = path.join(WEB_DIR, wanted)
  if (!file.startsWith(WEB_DIR) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) file = path.join(WEB_DIR, 'index.html') // 화면 주소는 모두 웹앱이 처리한다
  fs.readFile(file, (err, body) => {
    if (err) return res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('웹앱이 빌드되지 않았습니다 (npm run build:mobile)')
    // 휴대폰은 tailnet 중계를 거칠 수 있어 느리다. 압축하고, 이름에 해시가 붙은 파일은 다시 받지 않게 한다.
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '') && /\.(js|css|html|json|svg)$/.test(file)
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': /(index\.html|sw\.js|manifest\.json|version\.json)$/.test(file) ? 'no-cache' : file.includes(`${path.sep}_expo${path.sep}`) ? 'max-age=31536000, immutable' : 'max-age=3600',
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

// 같은 tailnet의 다른 컴퓨터가 내려준 웹앱이나 GitHub Pages의 웹앱이면 받는다(휴대폰 웹앱이 여러 컴퓨터에 붙는다).
// 다른 사이트의 페이지가 휴대폰 브라우저에서 몰래 접속하지 못하게, 브라우저면 tailnet 주소에서 연 페이지만 받는다.
function sameTailnet(origin, host) {
  const suffix = host.slice(host.indexOf('.'))
  try {
    const url = new URL(origin)
    return url.protocol === 'https:' && (url.hostname === host || (url.hostname.endsWith(suffix) && !url.hostname.slice(0, -suffix.length).includes('.')))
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

// attach(channel)은 붙은 기기의 연결({ send(text), close(), onmessage, onclose })을 원격 서버(hosting.js)에 넘긴다.
async function startRemote(attach) {
  const net = await tailnet()
  if (!net.login) throw new Error('Tailscale에 로그인되어 있지 않습니다')
  const allowed = (req) => trustedUid(peerUid(req.socket)) && req.headers['tailscale-user-login'] === net.login && (!req.headers.origin || sameTailnet(req.headers.origin, net.host) || WEB_APPS.includes(req.headers.origin))
  const server = http.createServer((req, res) => (allowed(req) ? serveFile(req, res) : res.writeHead(403).end()))
  const sockets = new WebSocketServer({ server, path: '/ws', maxPayload: 32 << 20, verifyClient: ({ req }) => allowed(req) })
  sockets.on('connection', (socket) => {
    const channel = { send: (text) => { if (socket.readyState === socket.OPEN) socket.send(text) }, close: () => socket.close(), onmessage: null, onclose: null }
    socket.on('message', (data) => channel.onmessage?.(String(data)))
    socket.on('close', () => channel.onclose?.())
    attach(channel)
  })
  await new Promise((done, fail) => server.once('error', (err) => fail(err.code === 'EADDRINUSE' ? new Error(`포트 ${PORT}을 다른 프로그램이 쓰고 있습니다`) : err)).listen(PORT, '127.0.0.1', done))
  const remote = {
    url: '',
    served: false,
    // 사용자가 serve를 켜고 끌 수 있으니 물을 때마다 다시 본다. httpsPort는 설정에서 고른 포트(안내용)다.
    async status(httpsPort = 443) {
      const now = await tailnet().catch(() => null)
      if (now) Object.assign(net, now)
      remote.served = net.port !== null && !net.funnel
      remote.url = remote.served ? `https://${net.host}${net.port === 443 ? '' : `:${net.port}`}` : ''
      const result = { url: remote.url, served: remote.served, port: PORT, httpsPort, command: serveCommand(httpsPort) }
      if (net.funnel) return { ...result, error: `https ${net.port} 포트에 Funnel(인터넷 공개)이 켜져 있어 쓰지 않습니다. tailnet 전용 포트로 옮기세요: ${serveCommand(net.port === 443 ? 8443 : 443)}` }
      if (!remote.served && net.taken.includes(httpsPort)) return { ...result, error: `https ${httpsPort} 포트는 다른 서비스가 쓰고 있습니다. 다른 포트(예: 8443)를 고르세요` }
      return result
    },
    close: () => { for (const socket of sockets.clients) socket.terminate(); sockets.close(); server.close() },
  }
  return remote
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

module.exports = { PORT, WEB_APPS, startRemote, serveCommand, sameTailnet, peers, peerUid }
