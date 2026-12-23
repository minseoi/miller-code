// 릴레이 너머 기기와 호스트 사이의 종단 간 암호화. 데스크톱·헤드리스 서버(Node)와 휴대폰 앱이 같이 쓴다.
// 릴레이는 아래의 hello/ready(공개키와 난수)만 보고, 그 뒤 내용은 암호문으로만 넘긴다.
//
// 키: 호스트는 고정 X25519 키를 갖고, 연결 코드에 담아 기기에 알린다(기기는 이 키를 믿는다).
//     기기는 서명용 Ed25519 키를 갖고, 연결할 때 호스트에 등록한다.
// 연결마다:
//   기기 → { t:'hello', v, ck: 기기 임시 공개키, cn: 난수 }
//   호스트 → { t:'ready', v, hk: 호스트 고정 공개키, he: 호스트 임시 공개키, hn: 난수 }
//   양쪽: ikm = X25519(기기 임시, 호스트 고정) ‖ X25519(기기 임시, 호스트 임시)
//         고정 키는 호스트가 진짜임을, 임시 키는 나중에 고정 키가 새어도 지난 대화를 못 풀게(전방 비밀성) 한다.
//         transcript = SHA-512(도메인 ‖ ck ‖ cn ‖ hk ‖ he ‖ hn)
//         키 = HKDF-SHA512(ikm, salt = cn ‖ hn, info = transcript) → 기기→호스트 키, 호스트→기기 키
//   그 뒤 모든 메시지는 secretbox(XSalsa20-Poly1305). nonce는 방향마다 0부터 하나씩 느는 번호라
//   빠지거나 순서가 바뀌거나 다시 보낸 메시지는 풀리지 않는다.
//   첫 암호 메시지로 기기가 자신을 밝힌다: { t:'auth', device, sig: Ed25519(transcript) } 또는 { t:'pair', ... }.
//
// nacl(tweetnacl)은 쓰는 쪽이 넘긴다(Node와 휴대폰 번들러가 각자 불러온다).

const VERSION = 1
const DOMAIN = 'miller-code-e2ee/v1'
const CODE_PREFIX = 'miller1-'

// ── 인코딩 ──
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function toBase64(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += ALPHABET[n >> 18 & 63] + ALPHABET[n >> 12 & 63] + (i + 1 < bytes.length ? ALPHABET[n >> 6 & 63] : '=') + (i + 2 < bytes.length ? ALPHABET[n & 63] : '=')
  }
  return out
}
const LOOKUP = new Map([...ALPHABET].map((c, i) => [c, i]).concat([['-', 62], ['_', 63]]))
function fromBase64(text) {
  const clean = String(text).replace(/[=\s]/g, '')
  const bytes = new Uint8Array(Math.floor(clean.length * 3 / 4))
  let bits = 0, value = 0, j = 0
  for (const c of clean) {
    const v = LOOKUP.get(c)
    if (v === undefined) throw new Error('잘못된 base64입니다')
    value = (value << 6) | v
    bits += 6
    if (bits >= 8) { bits -= 8; bytes[j++] = (value >> bits) & 255 }
  }
  return bytes.subarray(0, j)
}
const toBase64Url = (bytes) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const utf8 = (text) => new TextEncoder().encode(text)
const fromUtf8 = (bytes) => new TextDecoder().decode(bytes)
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

function createE2ee(nacl) {
  const random = (n) => nacl.randomBytes(n)
  const sha512 = (bytes) => nacl.hash(bytes)
  const sha256ish = (bytes) => sha512(bytes).subarray(0, 32) // 토큰 해시용(SHA-512 앞 32바이트)

  // HMAC-SHA512, HKDF-SHA512 (RFC 2104, RFC 5869)
  function hmac(key, data) {
    const block = 128
    let k = key.length > block ? sha512(key) : key
    const padded = new Uint8Array(block)
    padded.set(k)
    const inner = padded.map((b) => b ^ 0x36), outer = padded.map((b) => b ^ 0x5c)
    return sha512(concat(outer, sha512(concat(inner, data))))
  }
  function hkdf(ikm, salt, info, length) {
    const prk = hmac(salt, ikm)
    const out = []
    let prev = new Uint8Array(0)
    for (let i = 1; out.length * 64 < length; i++) {
      prev = hmac(prk, concat(prev, info, new Uint8Array([i])))
      out.push(prev)
    }
    return concat(...out).subarray(0, length)
  }
  function dh(secret, publicKey) {
    const shared = nacl.scalarMult(secret, publicKey)
    if (shared.every((b) => b === 0)) throw new Error('잘못된 공개키입니다') // 낮은 차수의 점
    return shared
  }

  // 호스트 ID: 공개키에서 나온다. 릴레이는 이 ID로 호스트를 찾는다.
  const hostIdOf = (publicKey) => toBase64Url(sha512(publicKey)).slice(0, 16)
  const tokenHash = (token) => toBase64Url(sha256ish(utf8(token)))
  const newToken = () => toBase64Url(random(32))

  // ── 연결 코드: 'miller1-' + base64url(JSON). 링크(https://릴레이/pair#miller1-...)도 받는다.
  function encodePairCode({ relay, hostKey, invite, name, expires }) {
    return CODE_PREFIX + toBase64Url(utf8(JSON.stringify({ v: VERSION, r: relay, k: hostKey, i: invite, n: name, e: expires })))
  }
  function decodePairCode(text) {
    const at = String(text).indexOf(CODE_PREFIX)
    if (at < 0) throw new Error('연결 코드가 아닙니다')
    let data
    try {
      data = JSON.parse(fromUtf8(fromBase64(String(text).slice(at + CODE_PREFIX.length).trim().split(/\s/)[0])))
    } catch {
      throw new Error('연결 코드가 잘렸거나 잘못되었습니다. 다시 복사해 주세요.')
    }
    if (data.v !== VERSION || !data.r || !data.k || !data.i) throw new Error('이 Miller Code가 모르는 연결 코드입니다')
    if (data.e && Date.now() > data.e) throw new Error('연결 코드가 만료되었습니다. 새로 만들어 주세요.')
    const hostKey = fromBase64(data.k)
    if (hostKey.length !== 32) throw new Error('연결 코드가 잘못되었습니다')
    return { relay: String(data.r).replace(/\/+$/, ''), hostKey: data.k, hostId: hostIdOf(hostKey), invite: data.i, name: data.n ?? '', expires: data.e }
  }

  // ── 채널 ──
  // { send(text), close(), onmessage, onclose }. onmessage를 달기 전에 온 메시지는 모았다가 달 때 넘긴다.
  // 웹소켓 같은 연결을 채널로 만들 때는 channel(send, close)로 만들고 deliver(text), closed()로 넣는다.
  function channelOf(send, close) {
    let handler = null, closedHandler = null, isClosed = false
    const queue = []
    const ch = {
      send, close,
      get onmessage() { return handler },
      set onmessage(fn) { handler = fn; while (handler && queue.length) handler(queue.shift()) },
      get onclose() { return closedHandler },
      set onclose(fn) { closedHandler = fn; if (isClosed && fn) fn() },
      deliver(text) { if (handler) handler(text); else queue.push(text) },
      closed() { if (isClosed) return; isClosed = true; closedHandler?.() },
    }
    return ch
  }

  // 암호화된 채널. raw도 같은 모양의 채널이다. 암호를 풀지 못하면 연결을 끊는다.
  function sealed(raw, sendKey, receiveKey) {
    let sent = 0, received = 0
    const nonceOf = (n) => {
      const nonce = new Uint8Array(24)
      new DataView(nonce.buffer).setUint32(16, Math.floor(n / 2 ** 32))
      new DataView(nonce.buffer).setUint32(20, n >>> 0)
      return nonce
    }
    const channel = channelOf((text) => raw.send(toBase64(nacl.secretbox(utf8(text), nonceOf(sent++), sendKey))), () => raw.close())
    raw.onmessage = (text) => {
      let opened = null
      try { opened = nacl.secretbox.open(fromBase64(text), nonceOf(received), receiveKey) } catch {}
      if (!opened) { raw.close(); return }
      received++
      channel.deliver(fromUtf8(opened))
    }
    raw.onclose = () => channel.closed()
    return channel
  }

  const keysFrom = (ikm, cn, hn, transcript) => {
    const okm = hkdf(ikm, concat(cn, hn), transcript, 64)
    return { toHost: okm.subarray(0, 32), toDevice: okm.subarray(32, 64) }
  }
  const transcriptOf = (ck, cn, hk, he, hn) => sha512(concat(utf8(DOMAIN), ck, cn, hk, he, hn))

  // 다음 메시지 하나를 기다린다.
  const nextMessage = (channel, timeout = 10000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error('응답이 없습니다')); channel.close() }, timeout)
    channel.onclose = () => { clearTimeout(timer); reject(new Error('연결이 끊겼습니다')) }
    channel.onmessage = (text) => { clearTimeout(timer); channel.onmessage = null; channel.onclose = null; resolve(text) }
  })
  const parse = (text) => { try { return JSON.parse(text) } catch { return {} } }

  // 기기 쪽. hostKey(base64)는 연결 코드에서 받아 믿는 키다. 다르면 거부한다.
  // hello는 transcript를 받아 첫 암호 메시지({ t:'auth' } 또는 { t:'pair' })를 만든다.
  async function connectDevice(raw, { hostKey, hello }) {
    const pinned = fromBase64(hostKey)
    const ce = nacl.box.keyPair(), cn = random(32)
    const waiting = nextMessage(raw)
    raw.send(JSON.stringify({ t: 'hello', v: VERSION, ck: toBase64(ce.publicKey), cn: toBase64(cn) }))
    const ready = parse(await waiting)
    if (ready.t !== 'ready' || ready.v !== VERSION) throw new Error('호스트가 암호화 연결을 시작하지 못했습니다')
    const hk = fromBase64(ready.hk), he = fromBase64(ready.he), hn = fromBase64(ready.hn)
    if (!equal(hk, pinned)) throw new Error('호스트의 키가 연결할 때와 다릅니다. 다른 컴퓨터이거나 키가 바뀌었습니다. 다시 연결해 주세요.')
    if (he.length !== 32 || hn.length !== 32) throw new Error('잘못된 응답입니다')
    const transcript = transcriptOf(ce.publicKey, cn, hk, he, hn)
    const keys = keysFrom(concat(dh(ce.secretKey, hk), dh(ce.secretKey, he)), cn, hn, transcript)
    const channel = sealed(raw, keys.toHost, keys.toDevice)
    const answer = nextMessage(channel)
    channel.send(JSON.stringify(hello(transcript)))
    const result = parse(await answer)
    if (result.t !== 'ok') { channel.close(); throw new Error(result.message || '호스트가 이 기기를 받지 않았습니다') }
    return { channel, result }
  }

  // 호스트 쪽. keyPair는 호스트 고정 키. admit(message, transcript)은 기기를 확인해 { ok } 응답을 돌려주거나 예외를 던진다.
  async function acceptDevice(raw, { keyPair, admit }) {
    const hello = parse(await nextMessage(raw))
    if (hello.t !== 'hello' || hello.v !== VERSION) throw new Error('알 수 없는 연결입니다')
    const ck = fromBase64(hello.ck), cn = fromBase64(hello.cn)
    if (ck.length !== 32 || cn.length !== 32) throw new Error('잘못된 연결입니다')
    const he = nacl.box.keyPair(), hn = random(32)
    raw.send(JSON.stringify({ t: 'ready', v: VERSION, hk: toBase64(keyPair.publicKey), he: toBase64(he.publicKey), hn: toBase64(hn) }))
    const transcript = transcriptOf(ck, cn, keyPair.publicKey, he.publicKey, hn)
    const keys = keysFrom(concat(dh(keyPair.secretKey, ck), dh(he.secretKey, ck)), cn, hn, transcript)
    const channel = sealed(raw, keys.toDevice, keys.toHost)
    const message = parse(await nextMessage(channel))
    try {
      const { reply, device } = await admit(message, transcript)
      channel.send(JSON.stringify({ t: 'ok', ...reply }))
      return { channel, device }
    } catch (err) {
      channel.send(JSON.stringify({ t: 'error', message: err.message }))
      setTimeout(() => channel.close(), 100)
      throw err
    }
  }

  // 기기 서명 키로 transcript에 서명한다. 호스트는 등록한 공개키로 확인한다.
  const signKeyPair = () => {
    const pair = nacl.sign.keyPair()
    return { publicKey: toBase64(pair.publicKey), secretKey: toBase64(pair.secretKey) }
  }
  const sign = (transcript, secretKey) => toBase64(nacl.sign.detached(concat(utf8(`${DOMAIN}/device`), transcript), fromBase64(secretKey)))
  const verify = (transcript, signature, publicKey) => {
    try {
      return nacl.sign.detached.verify(concat(utf8(`${DOMAIN}/device`), transcript), fromBase64(signature), fromBase64(publicKey))
    } catch {
      return false
    }
  }

  return { channelOf, hostIdOf, tokenHash, newToken, encodePairCode, decodePairCode, connectDevice, acceptDevice, signKeyPair, sign, verify, toBase64, fromBase64, hkdf, hmac }
}

module.exports = { createE2ee, CODE_PREFIX, VERSION }
