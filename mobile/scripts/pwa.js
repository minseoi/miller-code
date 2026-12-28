#!/usr/bin/env node
// expo export 뒤에 돌려 웹앱을 PWA로 만든다: manifest, 서비스 워커, 홈 화면 아이콘 태그.
// 홈 화면에 추가하면 주소창 없이 앱처럼 뜨고, 한 번 받은 뒤에는 앱 파일을 캐시에서 바로 연다.
// 데이터는 캐시하지 않는다. 모두 컴퓨터와 웹소켓으로 주고받는다.
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const dist = path.join(__dirname, '../dist')
const base = (process.env.MILLER_BASE_URL ?? '').replace(/\/+$/, '')
const index = path.join(dist, 'index.html')
if (!fs.existsSync(index)) throw new Error('dist/index.html이 없습니다. 먼저 expo export --platform web')

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))
const files = walk(dist).map((f) => path.relative(dist, f).split(path.sep).join('/')).filter((f) => !/^(sw\.js|404\.html|metadata\.json|version\.json)$/.test(f))

fs.writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify({
  name: 'Miller Code',
  short_name: 'Miller Code',
  description: '내 컴퓨터의 Claude Code 작업 공간을 휴대폰에서',
  id: `${base}/`,
  start_url: `${base}/`,
  scope: `${base}/`,
  display: 'standalone',
  background_color: '#161412',
  theme_color: '#161412',
  icons: [
    { src: `${base}/icon-192.png`, sizes: '192x192', type: 'image/png' },
    { src: `${base}/icon-512.png`, sizes: '512x512', type: 'image/png' },
    { src: `${base}/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 2))

let html = fs.readFileSync(index, 'utf8')
// 이 빌드의 버전. 웹앱이 version.json과 견주어 새 버전이 나왔는지 안다(업데이트 버튼).
const version = crypto.createHash('sha256').update(files.join('\n')).update(html).update(base).update(fs.readFileSync(__filename)).digest('hex').slice(0, 12)
html = html.replace(/<html lang="en">/, '<html lang="ko">').replace('</head>', `<link rel="manifest" href="${base}/manifest.json">
<meta name="theme-color" content="#161412">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<style>
/* 웹앱이라 링크·버튼·이미지를 길게 누르면 iOS가 미리보기와 메뉴(링크 열기, 이미지 저장)를 띄운다. 앱답게 끈다.
   입력칸은 붙여넣기 메뉴가 필요하니 그대로 둔다. 글자 선택(카드 본문 등)은 이것과 따로라 그대로 된다. */
* { -webkit-touch-callout: none; }
input, textarea, [contenteditable] { -webkit-touch-callout: default; }
</style>
<script>
// 홈 화면 앱의 상태 표시줄은 켤 때 한 번 정해진다. 다크면 화면을 노치 밑까지 깔고(흰 글자),
// 라이트면 iOS가 밝은 막대에 검은 글자로 그리게 한다(black-translucent는 글자가 늘 흰색이라).
(function () {
  var saved = localStorage.getItem('theme')
  var dark = saved === 'dark' || (saved !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]').content = dark ? 'black-translucent' : 'default'
  document.querySelector('meta[name="theme-color"]').content = dark ? '#1d1a17' : '#faf8f5'
})()
</script>
<meta name="apple-mobile-web-app-title" content="Miller Code">
<meta name="miller-version" content="${version}">
<link rel="apple-touch-icon" href="${base}/apple-touch-icon.png">
<script>if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('${base}/sw.js', { scope: '${base}/' }).catch(() => {}))</script>
</head>`)
// maximum-scale=1: 아이폰은 글자가 16px보다 작은 입력칸을 누르면 화면을 확대한다. 이걸 막는다.
// iOS는 이 값이 있어도 두 손가락 확대는 그대로 허락한다.
html = html.replace(/(<meta name="viewport" content=")([^"]*)"/, (m, a, v) => {
  for (const kv of ['viewport-fit=cover', 'maximum-scale=1']) if (!v.includes(kv.split('=')[0])) v += `, ${kv}`
  return `${a}${v}"`
})
fs.writeFileSync(index, html)
// GitHub Pages는 모르는 주소에 404.html을 준다. 웹앱이 주소를 나누므로 같은 내용을 둔다.
fs.writeFileSync(path.join(dist, '404.html'), html)

fs.writeFileSync(path.join(dist, 'version.json'), JSON.stringify({ version }))

// 버전이 바뀌면 새 서비스 워커가 옛 캐시를 지운다.
fs.writeFileSync(path.join(dist, 'sw.js'), `// scripts/pwa.js가 만든다
const CACHE = 'miller-${version}'
const BASE = ${JSON.stringify(base)}
const FILES = ${JSON.stringify(files.filter((f) => f !== 'index.html').map((f) => `${base}/${f}`))}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([BASE + '/', ...FILES])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('miller-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(BASE + '/') || url.pathname === '/miller-host.json' || url.pathname === BASE + '/version.json') return
  if (req.mode === 'navigate') {
    // 화면은 늘 새로 받아 본다(새 버전이 바로 보이게). 안 되면 캐시해 둔 것을 연다.
    event.respondWith(fetch(req).catch(() => caches.match(BASE + '/')))
    return
  }
  event.respondWith(caches.match(req).then((hit) => hit || fetch(req)))
})

// 컴퓨터(src/push.js)가 보낸 알림: 카드가 완료되거나 결정이 필요해졌다. iOS는 받은 푸시마다 알림을 띄워야 한다.
self.addEventListener('push', (event) => {
  let message = {}
  try { message = event.data ? event.data.json() : {} } catch {}
  event.waitUntil(self.registration.showNotification(message.title || 'Miller Code', {
    body: message.body || '', tag: message.tag, data: message.data || {}, icon: BASE + '/icon-192.png',
  }))
})
// 진단 기록(설정 › 진단 기록에서 본다). 서비스 워커는 localStorage가 없어 캐시에 남긴다.
const diag = (msg, data) => caches.open('diag-miller').then(async (cache) => {
  const old = await cache.match('/diag').then((r) => (r ? r.json() : []), () => [])
  await cache.put('/diag', new Response(JSON.stringify([...old, { t: Date.now(), src: 'sw', msg, data }].slice(-50))))
}).catch(() => {})
// 알림을 누르면 그 카드를 연다. 웹앱이 떠 있으면 새로 열지 않고 그 앱 안에서 카드로 옮겨 가게 한다(앱이 router로 연다).
// 새 문서로 열면 그 앞 기록이 앱 밖(빈 페이지)이 되어, 아이폰에서 밀어서 뒤로 가면 흰 화면에 사파리 화면이 뜬다.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const d = event.notification.data || {}
  const url = d.session && d.card && d.host && d.space
    ? BASE + '/' + encodeURIComponent(d.session) + '/' + encodeURIComponent(d.card) + '?' + new URLSearchParams({ host: d.host, space: d.space })
    : BASE + '/'
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    const open = list.find((c) => new URL(c.url).pathname.startsWith(BASE + '/'))
    await diag('알림 누름', { url, clients: list.map((c) => ({ url: c.url, visibility: c.visibilityState, focused: c.focused })), way: open ? 'message' : 'openWindow' })
    if (!open) return self.clients.openWindow(url).then((c) => diag('openWindow 끝', { client: c ? c.url : null }), (err) => diag('openWindow 실패', { error: String(err) }))
    open.postMessage({ type: 'miller-open', path: url.slice(BASE.length) || '/' })
    return open.focus().then(() => diag('focus 끝', {}), (err) => diag('focus 실패', { error: String(err) }))
  }))
})
`)
console.log(`PWA: ${files.length}개 파일, 기준 경로 '${base || '/'}', 버전 ${version}`)
