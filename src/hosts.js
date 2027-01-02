// 다른 컴퓨터(호스트)에 붙는 쪽. 원격 작업 공간의 요청을 그 호스트의 원격 서버(hosting.js)로 보낸다.
// 원격 작업 공간은 'miller://<호스트>/<그 호스트의 폴더>'로 부르고, 원격 터미널은 'miller://<호스트>#<번호>'로 부른다.
// 창은 이 이름을 로컬 폴더·터미널 번호처럼 그대로 쓰고, main이 이 파일로 길을 나눈다.
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const nacl = require('tweetnacl')
const WebSocket = require('ws')
const { createE2ee } = require('../shared/e2ee')

const e2ee = createE2ee(nacl)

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
// ws://나 wss://로 시작하면 그대로 붙는다(개발용). 'relay:<호스트 ID>'는 연결 코드로 등록한 호스트로, 릴레이를 거친다.
function socketUrl(host) {
  if (/^wss?:\/\//.test(host)) return new URL(host).pathname === '/' ? `${host.replace(/\/$/, '')}/ws` : host
  if (/^https:\/\//.test(host)) return `${host.replace(/^https/, 'wss').replace(/\/$/, '')}/ws`
  return `wss://${host}/ws`
}
const DIRECT_GRACE = 2500 // Tailscale로 바로 닿는지 먼저 보는 시간. 넘으면 릴레이도 함께 시도한다
// 붙어 있는 동안 ping으로 연결이 살아 있는지 본다. 릴레이나 네트워크가 소켓을 닫지 않은 채 죽으면
// 답이 영원히 오지 않아서, 기다리던 요청(복사본 맞추기 등)이 앱을 다시 켤 때까지 멈춰 있었다.
// 연결 확인. 한동안(idle) 아무것도 못 받았을 때만 ping을 보내고, misses번 연달아 답이 없어야 끊는다.
// 호스트가 바빠서 답이 늦는 것과 정말 끊긴 것을 가르려는 것이다. ping을 기다리는 사이 다른 데이터가 왔으면 놓친 것으로 치지 않는다.
const HEARTBEAT = { every: 10000, idle: 20000, timeout: 8000, misses: 3 }
const RELAY_ERRORS = { 4401: '이 기기의 연결이 해제되었습니다. 다시 연결해 주세요.', 4404: '호스트가 오프라인입니다' }

// 웹소켓을 채널({ send, close, onmessage, onclose })로 감싼다. 열리면 resolve, 열리기 전에 실패하면 reject.
function openSocket(url, { headers = {}, first } = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers, handshakeTimeout: 10000, maxPayload: 64 << 20 })
    const channel = e2ee.channelOf((text) => { if (socket.readyState === WebSocket.OPEN) socket.send(text) }, () => socket.terminate())
    let opened = false, error = ''
    socket.on('message', (data) => channel.deliver(String(data)))
    socket.on('unexpected-response', (_req, res) => {
      error = res.statusCode === 403 ? '호스트가 접속을 거절했습니다(같은 Tailscale 계정인지 확인하세요)' : `호스트가 응답하지 않습니다(${res.statusCode})`
      socket.terminate()
    })
    socket.on('error', (err) => { error ||= err.code === 'ENOTFOUND' ? '호스트를 찾지 못했습니다' : err.message })
    socket.on('close', (code, reason) => {
      if (opened) return channel.closed()
      reject(new Error(RELAY_ERRORS[code] ?? (String(reason) || error || '호스트에 연결하지 못했습니다')))
    })
    socket.on('open', async () => {
      try {
        if (first) await first(socket, channel)
        opened = true
        resolve(channel)
      } catch (err) {
        error = err.message
        socket.terminate()
      }
    })
  })
}

// 릴레이로 붙는다: 토큰으로 릴레이를 통과하고, 호스트와 암호화 인사를 한다.
async function openRelay(record, hello) {
  const raw = await openSocket(`${record.relay.replace(/^http/, 'ws')}/v1/connect/${record.hostId}`, {
    first: (socket, channel) => new Promise((resolve, reject) => {
      socket.send(JSON.stringify({ type: 'relay-auth', token: record.token }))
      channel.onmessage = (text) => {
        channel.onmessage = null
        try { if (JSON.parse(text).type === 'relay-hello') return resolve() } catch {}
        reject(new Error('릴레이가 잘못 응답했습니다'))
      }
    }),
  })
  return e2ee.connectDevice(raw, { hostKey: record.hostKey, hello })
}

// 연결 하나. 끊기면 다시 붙고, 붙어 있던 터미널을 다시 구독해 화면을 되살린다.
class Connection extends EventEmitter {
  constructor(host, paired, heartbeat = HEARTBEAT) {
    super()
    this.heartbeat = { ...HEARTBEAT, ...heartbeat }
    this.heard = 0 // 마지막으로 무엇이든 받은 시각
    this.host = host
    this.paired = paired // 릴레이 호스트의 등록 정보를 읽고 고친다
    this.status = 'connecting' // connecting | connected | disconnected
    this.via = '' // direct | relay
    this.pending = new Map()
    this.nextId = 1
    this.retry = 0
    this.attempt = 0
    this.closed = false
    this.connect()
  }

  // 개발할 때 tailscale serve 없이 붙으려면 MILLER_CODE_DEV_LOGIN에 tailnet 로그인을 넣는다(ws:// 주소에만).
  // 포트 없이 기기 이름만 적었으면 443을 먼저 보고, 안 되면 8443을 본다(443을 다른 서비스가 쓰는 컴퓨터).
  async openDirect(host) {
    const dev = process.env.MILLER_CODE_DEV_LOGIN && host.startsWith('ws://') ? { 'tailscale-user-login': process.env.MILLER_CODE_DEV_LOGIN } : {}
    const bare = !/^[a-z]+:\/\//i.test(host) && !/:\d+$/.test(host)
    const urls = this.workingUrl ? [this.workingUrl] : bare ? [socketUrl(host), socketUrl(`${host}:8443`)] : [socketUrl(host)]
    let error
    for (const url of urls) {
      try {
        const channel = await openSocket(url, { headers: dev })
        this.workingUrl = url
        return { channel, via: 'direct' }
      } catch (err) {
        error ??= err // 첫 번째(443) 오류를 알린다
      }
    }
    throw error
  }

  async openViaRelay(record) {
    const { channel, result } = await openRelay(record, (transcript) => ({ t: 'auth', device: record.deviceId, sig: e2ee.sign(transcript, record.signKey.secretKey) }))
    if ((result.direct ?? null) !== (record.direct ?? null) || result.name !== record.name) this.paired.update(this.host, { direct: result.direct ?? null, name: result.name })
    return { channel, via: 'relay' }
  }

  // 릴레이 호스트는 Tailscale 주소를 알면 그쪽을 먼저 보고, 잠깐 기다려도 안 되면 릴레이와 겨룬다. 먼저 붙는 쪽을 쓴다.
  open() {
    if (!isRelayHost(this.host)) return this.openDirect(this.host)
    const record = this.paired.get(this.host)
    if (!record) return Promise.reject(new Error('등록 정보가 없습니다. 연결 코드로 다시 연결해 주세요.'))
    if (!record.direct) return this.openViaRelay(record)
    return new Promise((resolve, reject) => {
      let done = false, running = 1, relayStarted = false, directError, relayError
      const win = (opened) => {
        if (done) return opened.channel.close() // 늦게 붙은 쪽은 닫는다
        done = true
        clearTimeout(timer)
        resolve(opened)
      }
      const settle = () => { if (!done && relayStarted && running === 0) { done = true; reject(relayError ?? directError) } }
      const startRelay = () => {
        if (relayStarted || done) return
        relayStarted = true
        running++
        this.openViaRelay(record).then(win, (err) => { relayError = err; running--; settle() })
      }
      const timer = setTimeout(startRelay, DIRECT_GRACE)
      this.openDirect(record.direct).then(win, (err) => { directError = err; running--; startRelay(); settle() })
    })
  }

  async connect() {
    clearTimeout(this.timer)
    const attempt = ++this.attempt
    let opened
    try {
      opened = await this.open()
    } catch (err) {
      return this.failed(attempt, err.message)
    }
    if (attempt !== this.attempt || this.closed) return opened.channel.close()
    const { channel, via } = opened
    this.channel = channel
    this.via = via
    channel.onmessage = (text) => this.receive(text)
    channel.onclose = () => {
      if (channel !== this.channel) return
      this.channel = null
      this.failed(attempt, this.status === 'connected' ? '호스트와 연결이 끊겼습니다' : '호스트에 연결하지 못했습니다')
    }
    try {
      const hello = await this.call('hello')
      if (hello?.protocol !== PROTOCOL) throw new Error(`호스트의 Miller Code 버전이 다릅니다(프로토콜 ${hello?.protocol ?? '?'}). 양쪽을 같은 버전으로 맞추세요.`)
      this.name = hello.name
      this.retry = 0
      this.setStatus('connected', '')
      this.beat(attempt, channel)
      this.emit('connected')
    } catch (err) {
      this.lastError = err.message
      channel.close()
    }
  }

  // 답이 없으면 소켓을 버리고 끊긴 것으로 친다. 기다리던 요청은 모두 실패로 끝나고 곧 다시 붙는다.
  beat(attempt, channel) {
    clearInterval(this.beatTimer)
    const { every, idle, timeout, misses: limit } = this.heartbeat
    let missed = 0, probing = false
    this.heard = Date.now()
    this.beatTimer = setInterval(() => {
      if (probing || channel !== this.channel) return
      if (Date.now() - this.heard < idle) { missed = 0; return }
      probing = true
      const before = this.heard
      this.callWithin(timeout, 'ping').then(() => { missed = 0 }, () => {
        if (channel !== this.channel) return
        if (this.heard > before) { missed = 0; return } // 답은 늦었지만 다른 데이터는 오고 있다
        if (++missed < limit) return
        this.channel = null
        channel.close()
        this.failed(attempt, '호스트가 응답하지 않습니다')
      }).finally(() => { probing = false })
    }, every)
  }

  // 기다리지 말고 지금 다시 붙어 본다(화면의 '다시 연결'). 붙어 있으면 아무것도 안 한다.
  retryNow() {
    if (this.closed || this.status === 'connected') return
    this.retry = 0
    this.setStatus('connecting', '')
    this.connect()
  }

  failed(attempt, error) {
    if (attempt !== this.attempt) return
    clearInterval(this.beatTimer)
    for (const call of this.pending.values()) call.reject(new Error('호스트와 연결이 끊겼습니다'))
    this.pending.clear()
    this.setStatus('disconnected', this.status === 'connected' ? error : (this.lastError || error))
    this.lastError = ''
    // 연결이 해제된 기기는 다시 연결할 때까지 붙지 않는다.
    if (!this.closed && this.error !== RELAY_ERRORS[4401]) this.timer = setTimeout(() => this.connect(), Math.min(1000 * 2 ** this.retry++, 30000) * (0.5 + Math.random())) // 여러 기기가 한꺼번에 몰려 붙지 않게 흩는다
  }

  receive(text) {
    this.heard = Date.now()
    let message
    try { message = JSON.parse(text) } catch { return }
    if (message.event) return this.emit('event', message)
    const call = this.pending.get(message.id)
    this.pending.delete(message.id)
    if (message.error) call?.reject(new Error(message.error))
    else call?.resolve(message.result)
  }

  setStatus(status, error) {
    if (this.status === status && this.error === error) return
    this.status = status
    this.error = error
    this.emit('status', status, error)
  }

  call(method, ...params) {
    if (!this.channel) return Promise.reject(new Error(this.error || '호스트에 연결되어 있지 않습니다'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.channel.send(JSON.stringify({ id, method, params }))
    })
  }

  // 시한 안에 답이 없으면 실패로 끝낸다. 늦게 온 답은 버린다.
  callWithin(timeout, method, ...params) {
    return new Promise((resolve, reject) => {
      const id = this.nextId // call()이 이 번호를 쓴다
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        reject(new Error('호스트가 응답하지 않습니다'))
      }, timeout)
      this.call(method, ...params).then(resolve, reject).finally(() => clearTimeout(timer))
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
      const timer = setTimeout(() => { this.off('connected', done); reject(new Error(this.error || '호스트에 연결하지 못했습니다')) }, timeout)
      const done = () => { clearTimeout(timer); resolve() }
      this.once('connected', done)
    })
  }

  close() {
    this.closed = true
    this.attempt++
    clearTimeout(this.timer)
    clearInterval(this.beatTimer)
    this.channel?.close()
  }
}

// 연결 코드로 등록한 호스트들. 데이터 폴더의 paired-hosts.json에 기기 키와 함께 둔다(이 사용자만 읽게).
const isRelayHost = (host) => host.startsWith('relay:')
function pairedStore(dataDir) {
  const file = path.join(dataDir, 'paired-hosts.json')
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return {} } }
  const write = (all) => {
    fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(all, null, 2), { mode: 0o600 })
    fs.renameSync(`${file}.tmp`, file)
  }
  return {
    get: (host) => read()[host],
    set: (host, record) => write({ ...read(), [host]: record }),
    update: (host, change) => { const all = read(); if (all[host]) write({ ...all, [host]: { ...all[host], ...change } }) },
    remove: (host) => { const all = read(); delete all[host]; write(all) },
  }
}

// 연결 코드로 이 기기를 호스트에 등록한다. 'relay:<호스트 ID>'를 돌려준다.
async function pair(paired, code, deviceName = os.hostname()) {
  const offer = e2ee.decodePairCode(code)
  const signKey = e2ee.signKeyPair()
  const token = e2ee.newToken()
  const record = { relay: offer.relay, hostId: offer.hostId, hostKey: offer.hostKey, token, signKey, name: offer.name, direct: null }
  const { channel, result } = await openRelay({ ...record, token: offer.invite }, (transcript) => ({
    t: 'pair',
    invite: offer.invite,
    device: { name: deviceName, signKey: signKey.publicKey, token },
    sig: e2ee.sign(transcript, signKey.secretKey),
  })).catch((err) => {
    // 릴레이는 쓰고 난 연결 코드를 모르는 토큰으로 본다.
    throw err.message === RELAY_ERRORS[4401] ? new Error('이미 쓰였거나 만료된 연결 코드입니다. 새로 만들어 주세요.') : err
  })
  channel.close()
  const host = `relay:${offer.hostId}`
  paired.set(host, { ...record, deviceId: result.deviceId, name: result.name, direct: result.direct ?? null })
  return { host, name: result.name }
}

// 호스트 연결들과 원격 터미널 구독. send(channel, ...args)로 창에 알린다(로컬 터미널과 같은 이름으로).
function createHosts(send, { dataDir, heartbeat }) {
  const paired = pairedStore(dataDir)
  const connections = new Map() // 호스트 -> Connection
  const subs = new Map() // 원격 터미널 이름 -> { seq, buffer } 화면을 받기 전에 온 출력은 buffer에 모았다가 잇는다

  function connection(host) {
    if (!connections.has(host)) {
      const conn = new Connection(host, paired, heartbeat)
      connections.set(host, conn)
      conn.on('status', (status, error) => send('hosts:status', host, { status, error, name: conn.name ?? paired.get(host)?.name, via: conn.via }))
      conn.on('connected', () => resubscribe(host))
      conn.on('event', (message) => onEvent(host, message))
    }
    return connections.get(host)
  }

  // 호스트에서 Claude가 연 localhost 주소는 이 컴퓨터의 localhost가 아니다. 호스트의 Tailscale 이름으로 바꾼다(포트는 그대로, http).
  // 릴레이로만 붙는 호스트는 닿을 길이 없으니 그대로 두고, 웹 탭이 못 연다고 알린다.
  function hostUrl(host, raw) {
    try {
      const url = new URL(raw)
      if (!/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(url.hostname)) return url.href
      const direct = host.startsWith('relay:') ? paired.get(host)?.direct : /^[a-z]+:\/\//i.test(host) ? host : `https://${host}`
      if (!direct) return url.href
      url.hostname = new URL(direct).hostname
      return url.href
    } catch {
      return raw
    }
  }

  function onEvent(host, message) {
    const key = message.terminal === undefined ? null : terminalKey(host, message.terminal)
    if (message.event === 'changed') return send('boards:changed')
    if (message.event === 'notice') return send('hosts:notice', host, message.message)
    if (message.event === 'web') return send('web:open', key, { url: hostUrl(host, message.url), mobile: message.mobile === true })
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
    status: () => Object.fromEntries([...connections].map(([host, c]) => [host, { status: c.status, error: c.error ?? '', name: c.name ?? paired.get(host)?.name, via: c.via }])),
    pair: (code, name) => pair(paired, code, name),
    close: () => { for (const c of connections.values()) c.close() },
  }
}

module.exports = { createHosts, isRemote, spaceKey, terminalKey, parseSpace, parseTerminal, PROTOCOL }
