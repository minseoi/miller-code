// 릴레이에 붙어 있는 호스트 쪽. Tailscale 없는 기기가 릴레이(relay/server.js)를 거쳐 이 컴퓨터에 붙게 한다.
// 기기마다 연결 코드로 한 번 등록하고, 그 뒤로는 기기 키로 자신을 밝힌다. 내용은 종단 간 암호화된다(shared/e2ee.js).
//
// 데이터 폴더의 파일:
//   relay-key.json  호스트 고정 키. 바뀌면 모든 기기를 다시 연결해야 한다
//   devices.json    등록한 기기 { id, name, signKey, tokenHash, pairedAt, lastSeen }
//   invites.json    아직 쓰지 않은 연결 코드의 토큰 해시와 만료 시각(10분, 한 번만)
// 헤드리스 서버의 CLI(pair, devices revoke)도 이 파일들을 고치고, 돌고 있는 서버는 바뀐 것을 읽는다.
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const nacl = require('tweetnacl')
const WebSocket = require('ws')
const { createE2ee } = require('../shared/e2ee')

const e2ee = createE2ee(nacl)
const INVITE_TTL = 10 * 60 * 1000

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback } }
function writeJson(file, value) {
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 })
  fs.renameSync(temp, file)
}

// 서버가 돌지 않아도 CLI가 쓰는 부분: 키, 기기 목록, 연결 코드 만들기
function relayFiles(dataDir) {
  const files = { key: path.join(dataDir, 'relay-key.json'), devices: path.join(dataDir, 'devices.json'), invites: path.join(dataDir, 'invites.json') }
  function keyPair() {
    const saved = readJson(files.key, null)
    if (saved) return { publicKey: e2ee.fromBase64(saved.publicKey), secretKey: e2ee.fromBase64(saved.secretKey) }
    const pair = nacl.box.keyPair()
    fs.mkdirSync(dataDir, { recursive: true })
    writeJson(files.key, { publicKey: e2ee.toBase64(pair.publicKey), secretKey: e2ee.toBase64(pair.secretKey) })
    return pair
  }
  const devices = () => readJson(files.devices, [])
  const invites = () => readJson(files.invites, []).filter((i) => i.expires > Date.now())
  return {
    files,
    keyPair,
    devices,
    saveDevices: (list) => writeJson(files.devices, list),
    invites,
    saveInvites: (list) => writeJson(files.invites, list),
    // 연결 코드를 만든다. relay는 릴레이 주소(https://...).
    createCode(relay, name = os.hostname()) {
      if (!relay) throw new Error('릴레이 주소를 먼저 정하세요')
      const invite = e2ee.newToken(), expires = Date.now() + INVITE_TTL
      writeJson(files.invites, [...invites(), { hash: e2ee.tokenHash(invite), expires }])
      return { code: e2ee.encodePairCode({ relay, hostKey: e2ee.toBase64(keyPair().publicKey), invite, name, expires }), expires }
    },
    revoke(idOrName) {
      const list = devices()
      const target = list.find((d) => d.id === idOrName) ?? list.find((d) => d.name === idOrName)
      if (!target) throw new Error('그런 기기가 없습니다')
      writeJson(files.devices, list.filter((d) => d !== target))
      return target
    },
  }
}

// serve(channel, device)는 기기를 확인한 암호화 채널을 원격 서버(hosting.js)에 넘긴다.
// onPaired(device)는 새 기기가 등록되었을 때, onStatus({ status, error })는 릴레이 연결이 바뀔 때 불린다.
function createRelayHost({ dataDir, serve, onPaired = () => {}, onStatus = () => {}, log = () => {}, direct = () => null }) {
  const store = relayFiles(dataDir)
  const keyPair = store.keyPair()
  const hostId = e2ee.hostIdOf(keyPair.publicKey)
  let config = null // { url, secret }
  let control = null
  let retry = 0
  let timer
  let status = { status: 'off', error: '' }
  const sessions = new Set() // { channel, device }
  const setStatus = (next, error = '') => { status = { status: next, error }; onStatus(status) }

  const allowedTokens = () => [...store.devices().map((d) => d.tokenHash), ...store.invites().map((i) => i.hash)]
  const pushTokens = () => { if (control?.readyState === WebSocket.OPEN && control.ready) control.send(JSON.stringify({ type: 'tokens', hashes: allowedTokens() })) }

  // 다른 프로세스(CLI)가 기기나 연결 코드를 바꾸면 릴레이에 알리고, 해제된 기기의 연결을 끊는다.
  let watchTimer
  let known = new Map(store.devices().map((d) => [d.id, d.tokenHash]))
  const changed = () => {
    clearTimeout(watchTimer)
    watchTimer = setTimeout(() => {
      const devices = store.devices()
      const ids = new Set(devices.map((d) => d.id))
      const revoked = [...known].filter(([id]) => !ids.has(id)).map(([, hash]) => hash)
      known = new Map(devices.map((d) => [d.id, d.tokenHash]))
      pushTokens()
      if (revoked.length && control?.ready) control.send(JSON.stringify({ type: 'revoke', hashes: revoked }))
      for (const session of sessions) if (!ids.has(session.device.id)) session.channel.close()
    }, 100)
  }
  const watcher = fs.watch(dataDir, (_event, file) => { if (file === 'devices.json' || file === 'invites.json') changed() })

  // 기기를 확인한다. 등록한 기기는 서명으로, 새 기기는 연결 코드의 토큰으로.
  async function admit(message, transcript) {
    const hello = { name: os.hostname(), hostId, direct: direct() }
    if (message.t === 'auth') {
      const devices = store.devices()
      const device = devices.find((d) => d.id === message.device)
      if (!device || !e2ee.verify(transcript, message.sig, device.signKey)) throw new Error('연결이 해제되었거나 모르는 기기입니다. 다시 연결해 주세요.')
      device.lastSeen = Date.now()
      store.saveDevices(devices)
      return { reply: hello, device }
    }
    if (message.t === 'pair') {
      const invites = store.invites()
      const hash = e2ee.tokenHash(String(message.invite))
      if (!invites.some((i) => i.hash === hash)) throw new Error('이미 쓰였거나 만료된 연결 코드입니다. 새로 만들어 주세요.')
      store.saveInvites(invites.filter((i) => i.hash !== hash)) // 한 번만 쓴다
      const { name, signKey, token } = message.device ?? {}
      if (typeof signKey !== 'string' || e2ee.fromBase64(signKey).length !== 32 || typeof token !== 'string' || token.length < 32) throw new Error('잘못된 기기 정보입니다')
      // 서명 키를 가졌는지 확인한다.
      if (!e2ee.verify(transcript, message.sig, signKey)) throw new Error('기기 키를 확인하지 못했습니다')
      const device = { id: crypto.randomUUID(), name: String(name || '이름 없는 기기').slice(0, 60), signKey, tokenHash: e2ee.tokenHash(token), pairedAt: Date.now(), lastSeen: Date.now() }
      store.saveDevices([...store.devices(), device])
      known.set(device.id, device.tokenHash)
      pushTokens()
      onPaired(device)
      return { reply: { ...hello, deviceId: device.id }, device }
    }
    throw new Error('알 수 없는 인사입니다')
  }

  // 기기 하나가 릴레이로 붙었다. 데이터 연결을 열어 잇고, 암호화 인사를 한다.
  function openData(connId, ticket) {
    const socket = new WebSocket(`${config.url.replace(/^http/, 'ws')}/v1/host/data/${connId}`, { maxPayload: 64 << 20, handshakeTimeout: 10000 })
    const raw = e2ee.channelOf((text) => { if (socket.readyState === WebSocket.OPEN) socket.send(text) }, () => socket.close())
    socket.on('message', (data) => raw.deliver(String(data)))
    socket.on('close', () => raw.closed())
    socket.on('error', () => {})
    socket.on('open', async () => {
      socket.send(JSON.stringify({ type: 'host-data-auth', ticket }))
      try {
        const { channel, device } = await e2ee.acceptDevice(raw, { keyPair, admit })
        const session = { channel, device }
        sessions.add(session)
        socket.on('close', () => sessions.delete(session))
        serve(channel, device)
      } catch (err) {
        log(`릴레이 연결을 받지 못했습니다: ${err.message}`)
      }
    })
  }

  function connect() {
    clearTimeout(timer)
    if (!config) return
    setStatus('connecting')
    const socket = new WebSocket(`${config.url.replace(/^http/, 'ws')}/v1/host/control`, { headers: { authorization: `Bearer ${config.secret}` }, handshakeTimeout: 10000 })
    control = socket
    let error = ''
    socket.on('open', () => socket.send(JSON.stringify({ type: 'host-hello', hostKey: e2ee.toBase64(keyPair.publicKey) })))
    socket.on('message', (data) => {
      let message
      try { message = JSON.parse(data) } catch { return }
      if (message.type === 'host-challenge') {
        const secret = nacl.box.open(e2ee.fromBase64(message.box), e2ee.fromBase64(message.nonce), e2ee.fromBase64(message.ephemeralKey), keyPair.secretKey)
        if (secret) socket.send(JSON.stringify({ type: 'host-proof', secret: Buffer.from(secret).toString('base64url') }))
      } else if (message.type === 'host-hello-ack') {
        socket.ready = true
        retry = 0
        pushTokens()
        setStatus('connected')
        log(`릴레이에 붙었습니다: ${config.url}`)
      } else if (message.type === 'conn-open') {
        openData(String(message.connId), String(message.ticket))
      }
    })
    socket.on('unexpected-response', (_req, res) => {
      error = res.statusCode === 401 ? '릴레이 비밀값이 맞지 않습니다' : `릴레이가 응답하지 않습니다(${res.statusCode})`
      socket.terminate()
    })
    socket.on('error', (err) => { error ||= err.code === 'ENOTFOUND' ? '릴레이 주소를 찾지 못했습니다' : err.message })
    socket.on('close', (code, reason) => {
      if (socket !== control) return
      control = null
      if (!config) return setStatus('off')
      setStatus('disconnected', error || String(reason) || '릴레이와 연결이 끊겼습니다')
      timer = setTimeout(connect, Math.min(1000 * 2 ** retry++, 60000) * (0.75 + Math.random() / 2))
    })
  }

  return {
    hostId,
    status: () => status,
    // { url, secret }을 주면 붙고, null이면 끊는다.
    configure(next) {
      const same = next && config && next.url === config.url && next.secret === config.secret
      if (same) return
      config = next?.url && next?.secret ? { url: next.url.replace(/\/+$/, ''), secret: next.secret } : null
      const old = control
      control = null
      old?.close()
      if (config) connect()
      else setStatus('off')
    },
    createCode(name) {
      const created = store.createCode(config?.url, name)
      pushTokens() // 바로 쓸 수 있게 릴레이에 알린다
      return created
    },
    devices: () => store.devices().map(({ id, name, pairedAt, lastSeen }) => ({ id, name, pairedAt, lastSeen, online: [...sessions].some((s) => s.device.id === id) })),
    revoke: (id) => { store.revoke(id); changed() },
    close() {
      watcher.close()
      clearTimeout(timer)
      config = null
      control?.close()
      for (const session of sessions) session.channel.close()
    },
  }
}

module.exports = { createRelayHost, relayFiles, e2ee }
