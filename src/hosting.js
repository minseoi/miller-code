// 원격 호스트: 이 컴퓨터의 작업 공간 중 공유한 것만 Tailscale 너머의 기기(휴대폰, 다른 컴퓨터의 Miller Code)에 연다.
// 데스크톱 앱(main.js)과 헤드리스 서버(server.js)가 같이 쓴다. 전송과 인증은 remote.js가 맡는다.
const crypto = require('node:crypto')
const os = require('node:os')
const path = require('node:path')
const { PORT, startRemote } = require('./remote')
const { createPush } = require('./push')
const { createRelayHost } = require('./relay-host')
const sync = require('./sync')
const { createRunners } = require('./runners')

// 원격 프로토콜 버전. 기기가 hello로 확인한다.
const PROTOCOL = 2

// 작업 폴더를 첫 인자로 받는 요청. 공유한 공간만 받는다.
const SPACE_METHODS = new Set([
  'sessions:list', 'sessions:transcript', 'sessions:rename-session', 'sessions:rename', 'sessions:open', 'sessions:new', 'sessions:close',
  'epics:add', 'epics:rename', 'epics:remove', 'epics:close', 'epics:assign', 'epics:doc', 'epics:read',
  'board:load', 'board:read', 'board:read-all', 'board:answer', 'board:follow-up', 'board:add-task', 'board:add-request', 'board:cancel',
  'files:list', 'files:read', 'files:create', 'files:rename', 'files:duplicate', 'files:path', 'files:trash', 'files:upload',
  'document:read', 'document:save', 'git', 'terminal:create',
])
// 둘째 인자가 세션 ID인 요청. 그 작업 공간의 세션만 받는다.
const SESSION_METHODS = new Set(['sessions:transcript', 'sessions:open', 'sessions:close', 'sessions:rename-session', 'board:load', 'board:read', 'board:read-all', 'board:answer', 'board:follow-up', 'board:add-task', 'board:add-request', 'board:cancel'])
// 터미널 번호를 첫 인자로 받는 요청. 공유한 공간의 터미널만 받는다.
const TERMINAL_METHODS = new Set(['terminal:write', 'terminal:resize', 'terminal:claim', 'terminal:kill', 'terminal:size'])
// 입력·크기는 어느 기기가 했는지 함께 넘긴다(마지막으로 입력한 기기의 크기를 따른다).
// 값은 기기 이름 앞에 오는 인자 수다.
const BY_CLIENT = new Map([['terminal:write', 2], ['terminal:resize', 3], ['terminal:claim', 1]])
// 다른 기기와 이 컴퓨터의 창도 다시 읽게 알리는 요청
const GIT_READS = new Set(['load', 'commitFiles'])
const CHANGING = /^(epics:(?!doc|read)|sessions:(rename|new|close|open)|git$|board:(move|read)|files:(create|rename|duplicate|trash)|document:save)/

// 앞의 n개 인자 뒤에 기기 이름을 붙인다. 빠진 인자는 undefined로 채운다.
const withClient = (params, n, client) => {
  const args = params.slice(0, n)
  args.length = n
  return [...args, client]
}

const inside = (dir, file) => {
  const relative = path.relative(dir, path.resolve(dir, String(file)))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

// onChanged()는 원격 기기가 무언가 바꿨을 때 불린다(이 컴퓨터의 창을 다시 그린다).
// 기기는 두 길로 붙는다: Tailscale(remote.js)과 릴레이(relay-host.js). 붙은 뒤에는 똑같이 다룬다.
function createHosting(core, { onChanged = () => {}, onPaired = () => {}, onRelayStatus = () => {}, log = () => {} } = {}) {
  let remote = null
  const clients = new Set() // { id, push, subs: 구독한 터미널 id 모음 }

  // 복사본 모드: 기기가 구독한 공간의 파일이 바뀌면 알린다(기기는 목록을 다시 받아 견준다).
  const watchers = sync.createWatchers({ onChange: (dir, subscribers) => { if (core.isShared(dir)) for (const client of subscribers) client.push({ event: 'sync', space: dir }) } })

  const spaceOf = (id) => core.terminals.get(id)?.meta?.space
  const needSpace = (dir) => {
    if (!core.isShared(dir)) throw new Error('공유하지 않은 작업 공간입니다')
    return dir
  }
  const needTerminal = (id) => {
    if (!core.isShared(spaceOf(id))) throw new Error('공유한 작업 공간의 터미널이 아닙니다')
    return id
  }
  // 문서는 작업 공간 안의 것만 읽고 쓴다.
  const needDocument = (dir, method, arg) => {
    const files = method === 'document:read' ? [arg] : [arg?.file ?? path.join(String(arg?.dir ?? ''), String(arg?.name ?? ''))]
    if (!files.every((file) => file && path.isAbsolute(String(file)) && inside(dir, file))) throw new Error('작업 공간 밖의 파일입니다')
  }

  const push = (filter, message) => { for (const client of clients) if (filter(client)) client.push(message) }
  const broadcast = (event) => push(() => true, { event })
  const changed = () => { broadcast('changed'); onChanged() }
  // 공유를 켜고 끄면 연결한 기기들이 작업 공간 목록을 다시 받게 알린다.
  const share = core.handlers['host:share']
  core.handlers['host:share'] = async (...args) => { const result = await share(...args); changed(); return result }
  // 실행 위치: 이 공간의 세션을 다른 컴퓨터에서 돌리고, 터미널과 카드 조작을 그쪽으로 전한다.
  const runners = createRunners(core, { push, onChanged: changed, log })

  core.events.on('terminal:data', (id, data, seq) => push((c) => c.subs.has(id), { event: 'output', terminal: id, data, seq }))
  core.events.on('terminal:resize', (id, cols, rows) => push((c) => c.subs.has(id), { event: 'resize', terminal: id, cols, rows }))
  core.events.on('terminal:exit', (id) => {
    push((c) => c.subs.has(id), { event: 'exit', terminal: id })
    for (const client of clients) client.subs.delete(id)
    broadcast('changed') // 터미널 목록을 다시 읽게 한다
  })
  // 만든 기기는 돌려받은 번호로 탭을 연다. 나머지 기기에 알린다.
  core.events.on('terminal:created', (id, meta, creator) => {
    if (!core.isShared(meta.space)) return
    push((c) => c.id !== creator, { event: 'created', terminal: id, meta })
    broadcast('changed') // 세션 목록에 새 세션이 생긴다
  })
  core.events.on('boards:changed', () => broadcast('changed'))
  // 공유한 작업 공간의 카드가 완료·결정 필요로 바뀌면 휴대폰에 푸시하고, 붙은 컴퓨터에는 알림을 띄우게 한다.
  const webPush = createPush(core.dataDir, { log })
  core.events.on('card:status', (notice) => {
    if (!core.isShared(notice.space)) return
    const { title, body, space, session, card } = notice
    push(() => true, { event: 'notice', message: `${title}\n${body}` })
    // 연결을 해제한 릴레이 기기의 구독에는 보내지 않는다(Tailscale로 구독한 기기는 device가 없다).
    const devices = new Set(relay.devices().map((d) => d.id))
    webPush.send({ title, body, tag: `${session}:${card}`, data: { space, session, card } }, (s) => !s.device || devices.has(s.device))
  })
  core.events.on('web:open', (id, request) => push((c) => c.subs.has(id), { event: 'web', terminal: id, ...request }))
  core.events.on('host:changed', () => broadcast('changed'))

  async function subscribe(client, id) {
    needTerminal(id)
    client.subs.add(id) // 먼저 구독하고 화면을 찍는다. 기기는 화면에 담긴 번호(seq)까지의 출력을 버린다
    const snapshot = await core.handlers['terminal:snapshot'](id)
    if (!snapshot) { client.subs.delete(id); return null }
    return { terminal: id, ...snapshot }
  }

  async function spaces() {
    const shared = core.hostSettings().shared
    const counts = await core.handlers['spaces:counts'](shared)
    return shared.map((dir, i) => ({ path: dir, name: path.basename(dir) || dir, ...counts[i], current: false }))
  }

  const methods = {
    ping: () => true,
    hello: () => ({ protocol: PROTOCOL, name: os.hostname() }),
    spaces,
    space: (_client, dir) => ({ path: needSpace(dir), name: path.basename(dir) || dir }),
    // 작업 공간을 열 때 붙일 터미널들
    'tabs:live': async (_client, dir) => {
      needSpace(dir)
      const local = [...core.terminals].filter(([, t]) => t.meta?.space === dir).map(([id, t]) => ({ attach: id, kind: t.meta.kind ?? '터미널' }))
      return runners.hasLinks(dir) ? [...local, ...await runners.liveTabs(dir)] : local
    },
    'terminal:subscribe': (client, id) => (runners.isProxy(id) ? runners.subscribe(client, id) : subscribe(client, id)),
    // 이 작업 공간의 세션을 돌릴 수 있는 다른 컴퓨터들
    // 실행 위치 설정. 모두 작업 공간을 첫 인자로 받는다(데스크톱 앱이 원격 공간 요청으로 길을 나누게).
    'runners:list': (_client, dir) => ({ self: os.hostname(), runners: runners.list(needSpace(dir)) }),
    'runners:add': async (_client, dir, target, name) => { needSpace(dir); const host = await runners.add(target, name); changed(); return host },
    'runners:spaces': (_client, dir, host) => { needSpace(dir); return runners.remoteSpaces(host) },
    'runners:link': (_client, dir, host, remoteDir) => { runners.link(needSpace(dir), host, remoteDir || null); changed() },
    'runners:remove': (_client, dir, host) => { needSpace(dir); runners.remove(host); changed() },
    'terminal:unsubscribe': (client, id) => { client.subs.delete(id) },
    'sync:manifest': async (_client, dir) => sync.manifest(needSpace(dir)),
    'sync:read': (_client, dir, file) => sync.read(needSpace(dir), file),
    'sync:watch': (client, dir) => watchers.add(needSpace(dir), client),
    'sync:unwatch': (client, dir) => { watchers.remove(dir, client) },
    // 휴대폰 웹앱의 푸시 알림. host는 그 기기에서 이 컴퓨터를 가리키는 이름이다(알림을 누르면 열 주소에 쓴다).
    'push:subscribe': (client, subscription, vapid, host) => { webPush.subscribe(subscription, vapid, { host, device: client.device?.id ?? null }) },
    'push:unsubscribe': (_client, endpoint) => { webPush.unsubscribe(String(endpoint)) },
    'push:status': (_client, endpoint) => webPush.has(String(endpoint)),
    // 이 컴퓨터의 Claude 계정과 사용 한도. 토큰은 내보내지 않는다.
    'claude:account': () => core.handlers['claude:account'](),
    // 하단바의 CPU·RAM. 원격 작업 공간을 보는 동안 그 기기가 2초마다 묻는다.
    'system:usage': (client) => core.usage(client.cpu ??= { idle: 0, total: 0 }),
    'claude:accounts': (_client, action, id, code) => core.handlers['claude:accounts'](action, id, code),
  }

  async function call(method, params, client) {
    if (Object.hasOwn(methods, method)) return methods[method](client, ...params)
    let result
    // 다른 컴퓨터에서 도는 세션과 터미널의 요청은 그쪽으로 보낸다.
    if (SPACE_METHODS.has(method) || TERMINAL_METHODS.has(method)) {
      if (SPACE_METHODS.has(method)) needSpace(params[0])
      const routed = await runners.call(method, params, client)
      if (routed !== undefined) {
        if (CHANGING.test(method)) changed()
        return routed
      }
    }
    if (SPACE_METHODS.has(method)) {
      const dir = needSpace(params[0])
      if (method.startsWith('document:')) needDocument(dir, method, params[1])
      if (SESSION_METHODS.has(method) && !core.sessionIn(dir, params[1])) throw new Error('이 작업 공간의 세션이 아닙니다')
      if (method === 'sessions:rename' && spaceOf(params[1]) !== dir) throw new Error('이 작업 공간의 터미널이 아닙니다')
      // 터미널을 여는 요청은 어느 기기가 열었는지 넘긴다.
      const creates = { 'terminal:create': 2, 'sessions:open': 2, 'sessions:new': 2 }[method]
      result = await core.handlers[method](...(creates ? withClient(params, creates, client.id) : params))
      if (method === 'sessions:list' && runners.hasLinks(dir)) result = await runners.mergeList(dir, result)
    } else if (TERMINAL_METHODS.has(method)) {
      needTerminal(params[0])
      const n = BY_CLIENT.get(method)
      result = await core.handlers[method](...(n ? withClient(params, n, client.id) : params))
    } else {
      throw new Error('알 수 없는 요청입니다')
    }
    // git의 읽기(load, commitFiles)는 바꾸는 요청이 아니다. 알리면 받은 기기가 다시 읽고, 그게 또 알림이 되어 끝없이 돈다.
    if (CHANGING.test(method) && !(method === 'git' && GIT_READS.has(params[1]))) changed()
    return result
  }

  // 붙은 기기의 연결({ send(text), close(), onmessage, onclose })을 받는다. 메시지는 { id, method, params } JSON이다.
  function attach(channel, device = null) {
    const client = { id: `remote-${crypto.randomUUID()}`, device, subs: new Set(), push: (message) => channel.send(JSON.stringify(message)) }
    clients.add(client)
    channel.onclose = () => {
      clients.delete(client)
      watchers.forget(client)
      core.sizes.forgetClient(client.id)
    }
    channel.onmessage = async (text) => {
      let message
      try { message = JSON.parse(text) } catch { return }
      const reply = (body) => channel.send(JSON.stringify({ id: message.id, ...body }))
      try {
        reply({ result: (await call(String(message.method), Array.isArray(message.params) ? message.params : [], client)) ?? null })
      } catch (err) {
        reply({ error: err.message })
      }
    }
  }

  const relay = createRelayHost({
    dataDir: core.dataDir,
    serve: attach,
    direct: () => (remote?.served ? remote.url : null), // tailscale serve로 열려 있으면 기기가 Tailscale로 바로 붙어 본다
    onPaired: (device) => { push(() => true, { event: 'notice', message: `새 기기가 연결되었습니다: ${device.name}` }); onPaired(device) },
    onStatus: onRelayStatus,
    log,
  })
  // 설정(host.json의 relay: { url, secret })대로 릴레이에 붙거나 끊는다.
  const configureRelay = () => relay.configure(core.hostSettings().relay)

  return {
    PORT,
    relay,
    runners,
    changed,
    configureRelay,
    get running() { return !!remote },
    async start() {
      remote ??= await startRemote(attach)
      return remote.status(core.hostSettings().httpsPort)
    },
    stop() {
      remote?.close() // 끊긴 기기는 attach의 onclose가 정리한다
      remote = null
    },
    close() {
      remote?.close()
      remote = null
      watchers.close()
      relay.close()
      runners.close()
    },
  }
}

module.exports = { createHosting, PROTOCOL }
