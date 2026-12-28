const test = require('node:test')
const assert = require('node:assert')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const webpush = require('web-push')
const { createCore } = require('../src/core')
const { createPush } = require('../src/push')

const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('카드가 완료·결정 필요로 바뀔 때만 card:status를 낸다', async (t) => {
  const dataDir = tempDir(t)
  process.env.CLAUDE_CONFIG_DIR = dataDir
  const boards = path.join(dataDir, 'boards')
  const write = (session, cards) => fs.writeFileSync(path.join(boards, `${session}.json`), JSON.stringify(cards))
  fs.mkdirSync(boards, { recursive: true })
  write('s1', [{ id: 'c1', title: '이미 끝남', status: 'done' }]) // 켤 때 있던 상태는 알리지 않는다

  const core = createCore({ dataDir })
  const notices = []
  core.events.on('card:status', (n) => notices.push(n))
  const watcher = core.watchBoards()
  t.after(() => watcher.close())
  const settle = () => new Promise((r) => setTimeout(r, 400))

  write('s1', [{ id: 'c1', title: '이미 끝남', status: 'done', read: true }, { id: 'c2', title: '빌드', status: 'working' }])
  await settle()
  assert.deepStrictEqual(notices, [])

  write('s1', [{ id: 'c1', title: '이미 끝남', status: 'done', read: true }, { id: 'c2', title: '빌드', status: 'needs_decision', question: '어느 쪽?' }])
  await settle()
  write('s2', [{ id: 'c1', title: '새 세션 카드', status: 'done', result: '다 했습니다' }])
  await settle()
  assert.deepStrictEqual(notices.map((n) => [n.session, n.card, n.status, n.title]), [
    ['s1', 'c2', 'needs_decision', '결정 필요 · 빌드'],
    ['s2', 'c1', 'done', '완료 · 새 세션 카드'],
  ])
  assert.match(notices[0].body, /#2\n어느 쪽\?/)
  assert.match(notices[1].body, /다 했습니다/)
})

test('구독은 기기가 만든 VAPID 키와 함께 저장하고 잘못된 값은 받지 않는다', async (t) => {
  const push = createPush(tempDir(t))
  // 휴대폰(push.web.ts)과 같은 방식으로 WebCrypto에서 키를 만든다.
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
  const vapid = { publicKey: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url'), privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d }
  const device = crypto.createECDH('prime256v1')
  device.generateKeys()
  const subscription = { endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: device.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }

  assert.throws(() => push.subscribe({ ...subscription, endpoint: 'http://evil' }, vapid), /잘못된 구독/)
  assert.throws(() => push.subscribe(subscription, { ...vapid, privateKey: 'x' }), /VAPID/)
  push.subscribe(subscription, vapid, { host: 'relay:h1' })
  assert.ok(push.has(subscription.endpoint))

  // web-push가 그 키로 요청을 만들 수 있어야 한다(VAPID 서명과 aes128gcm 암호화).
  const request = webpush.generateRequestDetails(subscription, '{"title":"t"}', { vapidDetails: { subject: 'https://github.com/minseoi/miller-code', ...vapid } })
  assert.match(request.headers.Authorization, /^vapid t=.+, k=/)
  assert.strictEqual(request.headers['Content-Encoding'], 'aes128gcm')

  push.unsubscribe(subscription.endpoint)
  assert.ok(!push.has(subscription.endpoint))
})
