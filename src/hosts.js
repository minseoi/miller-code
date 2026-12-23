// 다른 컴퓨터(호스트)에 붙는 쪽. 원격 작업 공간의 요청을 그 호스트의 원격 서버(hosting.js)로 보낸다.
// 원격 작업 공간은 'miller://<호스트>/<그 호스트의 폴더>'로 부르고, 원격 터미널은 'miller://<호스트>#<번호>'로 부른다.
// 창은 이 이름을 로컬 폴더·터미널 번호처럼 그대로 쓰고, main이 이 파일로 길을 나눈다.
const { EventEmitter } = require('node:events')
const WebSocket = require('ws')

const SCHEME = 'miller://'
const PROTOCOL = 2

const isRemote = (key) => typeof key === 'string' && key.startsWith(SCHEME)
// 호스트 주소에는 ws://127.0.0.1:6790 같은 것도 올 수 있어 인코딩해 둔다.
const spaceKey = (host, dir) => `${SCHEME}${encodeURIComponent(host)}${dir}`
const terminalKey = (host, id) => `${SCHEME}${encodeURIComponent(host)}#${id}`
function parseSpace(key) {
  const rest = key.slice(SCHEME.length)
  const slash = rest.indexOf('/')
  if (slash < 1) throw new Error('잘못된 원격 작업 공간입니다')
  return { host: decodeURIComponent(rest.slice(0, slash)), dir: rest.slice(slash) }
}
function parseTerminal(key) {
  const rest = key.slice(SCHEME.length)
  const hash = rest.lastIndexOf('#')
  const id = Number(rest.slice(hash + 1))
  if (hash < 1 || !Number.isSafeInteger(id)) throw new Error('잘못된 원격 터미널입니다')
  return { host: decodeURIComponent(rest.slice(0, hash)), id }
}

// 기기 이름(server)이나 tailnet 주소(server.tail1234.ts.net)는 tailscale serve의 https로,
// ws://나 wss://로 시작하면 그대로 붙는다(개발용).
function socketUrl(host) {
  if (/^wss?:\/\//.test(host)) return new URL(host).pathname === '/' ? `${host.replace(/\/$/, '')}/ws` : host
  return `wss://${host}/ws`
}

// 연결 하나. 끊기면 다시 붙고, 붙어 있던 터미널을 다시 구독해 화면을 되살린다.
class Connection extends EventEmitter {
  constructor(host) {
    super()
    this.host = host
    this.status = 'connecting' // connecting | connected | disconnected
    this.error = ''
    this.pending = new Map()
    this.nextId = 1
    this.retry = 0
    this.closed = false
    this.connect()
  }

  connect() {
    clearTimeout(this.timer)
    // 개발할 때 tailscale serve 없이 붙으려면 MILLER_CODE_DEV_LOGIN에 tailnet 로그인을 넣는다(ws:// 주소에만).
    const dev = process.env.MILLER_CODE_DEV_LOGIN && this.host.startsWith('ws://') ? { 'tailscale-user-login': process.env.MILLER_CODE_DEV_LOGIN } : {}
    const socket = new WebSocket(socketUrl(this.host), { headers: dev, handshakeTimeout: 10000, maxPayload: 64 << 20 })
    this.socket = socket
    socket.on('open', async () => {
      if (socket !== this.socket) return
      try {
        const hello = await this.call('hello')
        if (hello?.protocol !== PROTOCOL) throw new Error(`호스트의 Miller Code 버전이 다릅니다(프로토콜 ${hello?.protocol ?? '?'}). 양쪽을 같은 버전으로 맞추세요.`)
        this.name = hello.name
        this.retry = 0
        this.setStatus('connected', '')
        this.emit('connected')
      } catch (err) {
        this.setStatus('disconnected', err.message)
        socket.close()
      }
    })
    socket.on('message', (data) => {
      let message
      try { message = JSON.parse(data) } catch { return }
      if (message.event) return this.emit('event', message)
      const call = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) call?.reject(new Error(message.error))
      else call?.resolve(message.result)
    })
    socket.on('unexpected-response', (_req, res) => {
      socket.removeAllListeners('error')
      socket.on('error', () => {})
      this.error = res.statusCode === 403 ? '호스트가 접속을 거절했습니다(같은 Tailscale 계정인지 확인하세요)' : `호스트가 응답하지 않습니다(${res.statusCode})`
      socket.terminate()
    })
    socket.on('error', (err) => { this.error ||= err.code === 'ENOTFOUND' ? '호스트를 찾지 못했습니다' : err.message })
    socket.on('close', () => {
      if (socket !== this.socket) return
      for (const call of this.pending.values()) call.reject(new Error('호스트와 연결이 끊겼습니다'))
      this.pending.clear()
      const wasConnected = this.status === 'connected'
      this.setStatus('disconnected', this.error || (wasConnected ? '호스트와 연결이 끊겼습니다' : '호스트에 연결하지 못했습니다'))
      this.error = ''
      if (!this.closed) this.timer = setTimeout(() => this.connect(), Math.min(1000 * 2 ** this.retry++, 30000))
    })
  }

  setStatus(status, error) {
    if (this.status === status && this.error === error) return
    this.status = status
    this.lastError = error
    this.emit('status', status, error)
  }

  call(method, ...params) {
    if (this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error(this.lastError || '호스트에 연결되어 있지 않습니다'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  // 답을 기다리지 않는 요청(키 입력, 크기). 끊겨 있으면 버린다.
  send(method, ...params) {
    this.call(method, ...params).catch(() => {})
  }

  // 지금 붙어 있지 않으면 잠깐 기다린다(앱을 켜자마자 원격 공간을 열 때).
  ready(timeout = 8000) {
    if (this.status === 'connected') return Promise.resolve()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.off('connected', done); reject(new Error(this.lastError || '호스트에 연결하지 못했습니다')) }, timeout)
      const done = () => { clearTimeout(timer); resolve() }
      this.once('connected', done)
    })
  }

  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.socket?.terminate()
  }
}

// 호스트 연결들과 원격 터미널 구독. send(channel, ...args)로 창에 알린다(로컬 터미널과 같은 이름으로).
function createHosts(send) {
  const connections = new Map() // 호스트 -> Connection
  const subs = new Map() // 원격 터미널 이름 -> { seq, buffer } 화면을 받기 전에 온 출력은 buffer에 모았다가 잇는다

  function connection(host) {
    if (!connections.has(host)) {
      const conn = new Connection(host)
      connections.set(host, conn)
      conn.on('status', (status, error) => send('hosts:status', host, { status, error, name: conn.name }))
      conn.on('connected', () => resubscribe(host))
      conn.on('event', (message) => onEvent(host, message))
    }
    return connections.get(host)
  }

  function onEvent(host, message) {
    const key = message.terminal === undefined ? null : terminalKey(host, message.terminal)
    if (message.event === 'changed') return send('boards:changed')
    if (message.event === 'created') return send('terminal:created', key, { ...message.meta, space: spaceKey(host, message.meta.space) })
    const sub = subs.get(key)
    if (!sub) return
    if (message.event === 'output') {
      if (sub.buffer) sub.buffer.push(message)
      else if (message.seq > sub.seq) send('terminal:data', key, message.data)
    } else if (message.event === 'resize') {
      send('terminal:resize', key, message.cols, message.rows)
    } else if (message.event === 'exit') {
      subs.delete(key)
      send('terminal:exit', key)
    }
  }

  // 화면을 받고, 그사이 온 출력 중 화면에 담기지 않은 것만 잇는다.
  async function subscribe(key) {
    const { host, id } = parseTerminal(key)
    const sub = { seq: 0, buffer: [] }
    subs.set(key, sub)
    let snapshot
    try {
      snapshot = await connection(host).call('terminal:subscribe', id)
    } catch (err) {
      subs.delete(key)
      throw err
    }
    if (!snapshot) {
      subs.delete(key)
      return null
    }
    sub.seq = snapshot.seq
    const late = sub.buffer.filter((m) => m.seq > snapshot.seq).map((m) => m.data).join('')
    sub.buffer = null
    return { data: snapshot.data + late, cols: snapshot.cols, rows: snapshot.rows }
  }

  // 다시 붙으면 보던 터미널의 화면을 새로 받아 바꾼다. 그새 끝난 터미널은 닫는다.
  async function resubscribe(host) {
    for (const key of [...subs.keys()]) {
      if (parseTerminal(key).host !== host) continue
      try {
        const replay = await subscribe(key)
        if (replay) send('terminal:replay', key, replay)
        else send('terminal:exit', key)
      } catch {}
    }
  }

  function unsubscribe(key) {
    if (!subs.delete(key)) return
    const { host, id } = parseTerminal(key)
    connection(host).send('terminal:unsubscribe', id)
  }

  return {
    connection,
    subscribe,
    unsubscribe,
    status: () => Object.fromEntries([...connections].map(([host, c]) => [host, { status: c.status, error: c.lastError ?? '', name: c.name }])),
    close: () => { for (const c of connections.values()) c.close() },
  }
}

module.exports = { createHosts, isRemote, spaceKey, terminalKey, parseSpace, parseTerminal, PROTOCOL }
