// 휴대폰 웹앱(PWA)에 보내는 Web Push. Apple 개발자 등록 없이 VAPID 키로 보낸다.
// 브라우저는 구독을 하나만, 그것도 VAPID 키 하나에 묶어 만든다. 휴대폰은 여러 컴퓨터에 붙으므로
// 키 쌍은 휴대폰이 만들고, 구독과 함께 붙는 컴퓨터마다 건넨다(mobile/src/push.web.ts). 모두 내 컴퓨터다.
// 구독은 dataDir/push.json에 둔다. 푸시는 이 컴퓨터가 구독 주소(애플은 web.push.apple.com)로 바로 보낸다.
const fs = require('node:fs')
const path = require('node:path')
const webpush = require('web-push')

// VAPID 연락처. Apple은 이 값이 없거나 localhost면 거절한다.
const SUBJECT = 'https://github.com/minseoi/miller-code'

const base64url = (text, bytes) => typeof text === 'string' && /^[\w-]+$/.test(text) && Buffer.from(text, 'base64url').length === bytes

function createPush(dataDir, { log = () => {} } = {}) {
  const file = path.join(dataDir, 'push.json')
  const subscriptions = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).subscriptions ?? [] } catch { return [] } }
  const save = (list) => {
    fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ subscriptions: list }, null, 2), { mode: 0o600 }) // VAPID 개인 키가 들어 있다
    fs.renameSync(`${file}.tmp`, file)
  }

  return {
    // subscription은 PushSubscription.toJSON(), vapid는 { publicKey, privateKey }(base64url).
    // host는 기기 쪽에서 이 컴퓨터를 가리키는 이름이다(알림을 누르면 열 주소에 쓴다).
    subscribe(subscription, vapid, { host, device } = {}) {
      if (typeof subscription?.endpoint !== 'string' || !/^https:\/\//.test(subscription.endpoint) || !base64url(subscription.keys?.p256dh, 65) || !base64url(subscription.keys?.auth, 16)) throw new Error('잘못된 구독입니다')
      if (!base64url(vapid?.publicKey, 65) || !base64url(vapid?.privateKey, 32)) throw new Error('잘못된 VAPID 키입니다')
      const entry = {
        endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        vapid: { publicKey: vapid.publicKey, privateKey: vapid.privateKey }, host: String(host ?? ''), device: device ?? null, added: Date.now(),
      }
      save([...subscriptions().filter((s) => s.endpoint !== entry.endpoint), entry])
    },
    unsubscribe(endpoint) { save(subscriptions().filter((s) => s.endpoint !== endpoint)) },
    has: (endpoint) => subscriptions().some((s) => s.endpoint === endpoint),
    // message: { title, body, tag, data }. data에는 그 기기의 host가 더해진다. allowed(구독)이 거짓인 구독은 건너뛴다.
    async send(message, allowed = () => true) {
      const list = subscriptions().filter(allowed)
      const gone = []
      await Promise.all(list.map((s) => webpush.sendNotification(s, JSON.stringify({ ...message, data: { ...message.data, host: s.host } }), {
        vapidDetails: { subject: SUBJECT, ...s.vapid },
        TTL: 60 * 60 * 24,
        urgency: 'high',
      }).catch((err) => {
        if (err.statusCode === 404 || err.statusCode === 410) gone.push(s.endpoint) // 기기가 구독을 끊었다
        else log(`푸시를 보내지 못했습니다: ${err.statusCode ?? ''} ${err.body || err.message}`)
      })))
      if (gone.length) save(subscriptions().filter((s) => !gone.includes(s.endpoint)))
    },
  }
}

module.exports = { createPush }
