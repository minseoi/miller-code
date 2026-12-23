const test = require('node:test')
const assert = require('node:assert')
const crypto = require('node:crypto')
const nacl = require('tweetnacl')
const { createE2ee } = require('../shared/e2ee')

const e2ee = createE2ee(nacl)

// 서로 이어진 두 채널. tap(text)으로 지나가는 메시지를 보거나 바꿀 수 있다(릴레이 자리).
function pipe(tap = (t) => t) {
  let a, b
  a = e2ee.channelOf((text) => setImmediate(() => { const t = tap(text, 'a'); if (t !== null) b.deliver(t) }), () => { a.closed(); b.closed() })
  b = e2ee.channelOf((text) => setImmediate(() => { const t = tap(text, 'b'); if (t !== null) a.deliver(t) }), () => { a.closed(); b.closed() })
  return [a, b]
}
const hostKeys = nacl.box.keyPair()
const hostKey = e2ee.toBase64(hostKeys.publicKey)
const device = e2ee.signKeyPair()
const admit = async (message, transcript) => {
  if (message.t !== 'auth' || !e2ee.verify(transcript, message.sig, device.publicKey)) throw new Error('모르는 기기입니다')
  return { reply: { name: 'host' }, device: 'd1' }
}
const hello = (transcript) => ({ t: 'auth', device: 'd1', sig: e2ee.sign(transcript, device.secretKey) })

test('HMAC·HKDF-SHA512가 node:crypto와 같다', () => {
  const key = crypto.randomBytes(200), data = crypto.randomBytes(77)
  assert.deepStrictEqual(Buffer.from(e2ee.hmac(key, data)), crypto.createHmac('sha512', key).update(data).digest())
  const ikm = crypto.randomBytes(64), salt = crypto.randomBytes(64), info = crypto.randomBytes(64)
  assert.deepStrictEqual(Buffer.from(e2ee.hkdf(ikm, salt, info, 100)), Buffer.from(crypto.hkdfSync('sha512', ikm, salt, info, 100)))
})

test('기기와 호스트가 암호화 채널로 주고받고, 릴레이는 내용을 못 본다', async () => {
  const seen = []
  const [d, h] = pipe((t) => { seen.push(t); return t })
  const [dev, host] = await Promise.all([
    e2ee.connectDevice(d, { hostKey, hello }),
    e2ee.acceptDevice(h, { keyPair: hostKeys, admit }),
  ])
  assert.strictEqual(dev.result.name, 'host')
  assert.strictEqual(host.device, 'd1')
  const got = new Promise((r) => { host.channel.onmessage = r })
  dev.channel.send('{"method":"비밀 요청"}')
  assert.strictEqual(await got, '{"method":"비밀 요청"}')
  assert.ok(!seen.some((t) => t.includes('비밀') || t.includes('auth')))
})

test('호스트 키가 다르면 기기가 거부한다', async () => {
  const [d, h] = pipe()
  const other = nacl.box.keyPair()
  const result = await Promise.allSettled([
    e2ee.connectDevice(d, { hostKey, hello }),
    e2ee.acceptDevice(h, { keyPair: other, admit }),
  ])
  assert.match(result[0].reason.message, /키가 연결할 때와 다릅니다/)
})

test('등록하지 않은 기기는 호스트가 거부한다', async () => {
  const [d, h] = pipe()
  const stranger = e2ee.signKeyPair()
  const result = await Promise.allSettled([
    e2ee.connectDevice(d, { hostKey, hello: (t) => ({ t: 'auth', device: 'd1', sig: e2ee.sign(t, stranger.secretKey) }) }),
    e2ee.acceptDevice(h, { keyPair: hostKeys, admit }),
  ])
  assert.match(result[0].reason.message, /모르는 기기/)
  assert.strictEqual(result[1].status, 'rejected')
})

test('다시 보낸 암호 메시지는 연결을 끊는다', async () => {
  let mode = 'pass', last = null
  const [d, h] = pipe((t, from) => {
    if (from !== 'a') return t
    if (mode === 'replay') return last
    last = t
    return t
  })
  const [dev, host] = await Promise.all([e2ee.connectDevice(d, { hostKey, hello }), e2ee.acceptDevice(h, { keyPair: hostKeys, admit })])
  const got = []
  host.channel.onmessage = (t) => got.push(t)
  const closed = new Promise((r) => { host.channel.onclose = r })
  dev.channel.send('one')
  await new Promise((r) => setTimeout(r, 20))
  mode = 'replay'
  dev.channel.send('two')
  await closed
  assert.deepStrictEqual(got, ['one'])
})

test('연결 코드를 만들고 읽는다. 링크 모양도 받는다', () => {
  const code = e2ee.encodePairCode({ relay: 'https://relay.example.com/', hostKey, invite: 'inv', name: 'server', expires: Date.now() + 60000 })
  const parsed = e2ee.decodePairCode(`https://relay.example.com/pair#${code}`)
  assert.strictEqual(parsed.relay, 'https://relay.example.com')
  assert.strictEqual(parsed.hostId, e2ee.hostIdOf(hostKeys.publicKey))
  assert.strictEqual(parsed.invite, 'inv')
  assert.throws(() => e2ee.decodePairCode(code.slice(0, 30)), /잘렸거나/)
  assert.throws(() => e2ee.decodePairCode(e2ee.encodePairCode({ relay: 'x', hostKey, invite: 'i', expires: Date.now() - 1 })), /만료/)
})
