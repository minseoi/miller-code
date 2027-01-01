// 실행 위치: 이 컴퓨터(A)의 작업 공간 세션을 다른 컴퓨터(B, 예: 고성능 데스크톱)에서 돌린다.
// A는 B의 원격 서버(hosting.js)에 클라이언트로 붙어(hosts.js), 세션을 B에서 열고, B의 카드와 대화 기록을
// A의 데이터 폴더에 보관한다. 휴대폰과 다른 기기는 A에만 붙어 있으면 되고, A가 터미널과 카드 조작을 B로 전한다.
//
// runners.json: { runners: { 호스트: { name } }, links: { A의 작업 폴더: { 호스트: B의 작업 폴더 } } }
// remote-sessions.json: { 세션 ID: { space, host, dir, open, title, updatedAt } }  B에서 돈 적 있는 세션
// remote-sessions/<세션>.jsonl: B에서 따라 받은 대화 기록(나중에 다른 컴퓨터에서 이어 갈 때 쓴다)
const fs = require('node:fs')
const path = require('node:path')
const { createScreens } = require('./screens')
const { readCards, changeCards, lock } = require('../plugin/board')
const { epicsDir, readEpics } = require('../plugin/epics')

const PROXY_BASE = 8e15 // 중계 터미널 번호. 이 컴퓨터의 터미널 번호(Date.now() 근처)와 겹치지 않는다
const CALL_TIMEOUT = 8000
const SYNC_DELAY = 300 // B가 바뀌었다고 여러 번 알려 오면 잠깐 모아 한 번 받는다
const RANK = (s) => (s.decisions ? 0 : s.unread ? 1 : 2)

const readJson = (file, fallback) => { try { return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) } } catch { return fallback } }
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(value, null, 2), { mode: 0o600 })
  fs.renameSync(`${file}.${process.pid}.tmp`, file)
}

// 실행 위치 설정(runners.json). 서버와 CLI(다른 프로세스)가 같이 바꾸므로 카드 파일과 같은 잠금 안에서 읽고 쓴다.
function runnerStore(dataDir) {
  const file = path.join(dataDir, 'runners.json')
  const config = () => readJson(file, { runners: {}, links: {} })
  function changeConfig(change) {
    fs.mkdirSync(dataDir, { recursive: true })
    const unlock = lock(file)
    try {
      const next = config()
      const result = change(next)
      writeJson(file, next)
      return result
    } finally {
      unlock()
    }
  }
  return { file, config, changeConfig }
}

function createRunners(core, { push = () => {}, onChanged = () => {}, createHosts = require('./hosts').createHosts, log = () => {} } = {}) {
  const recordsFile = path.join(core.dataDir, 'remote-sessions.json')
  const transcriptsDir = path.join(core.dataDir, 'remote-sessions')

  const { config, changeConfig } = runnerStore(core.dataDir)
  let records = readJson(recordsFile, {})
  const saveRecords = () => writeJson(recordsFile, records)

  // ── B와의 연결 ──
  const screens = createScreens()
  const proxies = new Map() // 중계 번호 -> { host, id, space }
  const proxyOf = new Map() // '호스트#B의 번호' -> 중계 번호
  let nextProxy = PROXY_BASE
  const keyOf = (host, id) => `${host}#${id}`
  function proxy(host, id, space) {
    const key = keyOf(host, id)
    if (!proxyOf.has(key)) {
      const number = nextProxy++
      proxyOf.set(key, number)
      proxies.set(number, { host, id, space })
    }
    return proxyOf.get(key)
  }
  const { terminalKey, parseTerminal } = require('./hosts')
  const proxyOfKey = (key) => { const { host, id } = parseTerminal(key); return proxyOf.get(keyOf(host, id)) }

  // B에서 온 알림. 여기서 난 오류가 서버를 죽이지 않게 막는다.
  const hosts = createHosts((channel, ...args) => {
    try { fromRunner(channel, args) } catch (err) { log(`실행 위치 알림 처리 실패: ${err.message}`) }
  }, { dataDir: core.dataDir })

  function fromRunner(channel, args) {
    if (channel === 'boards:changed' || channel === 'terminal:created') return scheduleSync()
    if (channel === 'hosts:status') {
      if (args[1]?.status === 'connected') scheduleSync()
      return onChanged()
    }
    if (!channel.startsWith('terminal:') || typeof args[0] !== 'string') return
    const number = proxyOfKey(args[0])
    if (number === undefined) return
    const subscribed = (c) => c.subs.has(number)
    if (channel === 'terminal:data') {
      push(subscribed, { event: 'output', terminal: number, data: args[1], seq: screens.write(number, args[1]) })
    } else if (channel === 'terminal:resize') {
      screens.resize(number, args[1], args[2])
      push(subscribed, { event: 'resize', terminal: number, cols: args[1], rows: args[2] })
    } else if (channel === 'terminal:replay') {
      // B와 다시 붙었다: 화면을 새로 받아 지운 뒤 다시 그린다.
      const { data, cols, rows } = args[1]
      screens.open(number, { cols, rows, data })
      push(subscribed, { event: 'output', terminal: number, data: `\x1bc${data}`, seq: screens.write(number, '') })
    } else if (channel === 'terminal:exit') {
      screens.close(number)
      push(subscribed, { event: 'exit', terminal: number })
      const { host, id } = proxies.get(number)
      proxies.delete(number)
      proxyOf.delete(keyOf(host, id))
      onChanged()
    }
  }

  const connected = (host) => hosts.status()[host]?.status === 'connected'
  const conn = (host) => hosts.connection(host)
  function callOn(host, method, ...params) {
    if (!connected(host)) {
      hosts.connection(host) // 아직 안 붙었으면 붙기 시작한다
      return Promise.reject(new Error(`${config().runners[host]?.name ?? host}에 연결되어 있지 않습니다`))
    }
    return conn(host).callWithin(CALL_TIMEOUT, method, ...params)
  }

  // ── 작업 공간과 세션 ──
  const linksOf = (dir) => Object.entries(config().links[dir] ?? {}).filter(([host]) => config().runners[host])
  const hasLinks = (dir) => linksOf(dir).length > 0
  const ownerOf = (dir, session) => {
    const record = records[session]
    return record && record.space === dir && config().links[dir]?.[record.host] ? record : null
  }
  const nameOf = (host) => config().runners[host]?.name ?? host

  // 더해 둔 컴퓨터 전부와 이 공간을 그 컴퓨터의 어느 폴더에 연결했는지(dir, 없으면 null)
  const list = (dir) => Object.keys(config().runners).map((host) => ({ host, name: nameOf(host), dir: config().links[dir]?.[host] ?? null, status: hosts.status()[host]?.status ?? 'connecting' }))

  // ── 설정 ── CLI(server.js runner)와 화면이 같이 쓴다
  // target: Tailscale 기기 이름(또는 주소)이나 그 컴퓨터가 만든 연결 코드
  async function add(target, name) {
    target = String(target ?? '').trim()
    name = String(name ?? '').trim().slice(0, 40)
    if (!target || !name) throw new Error('주소와 이름을 넣어 주세요')
    let host = target
    if (target.includes(require('../shared/e2ee').CODE_PREFIX)) host = (await hosts.pair(target, `${require('node:os').hostname()} (실행 위치)`)).host
    else if (/\s/.test(target)) throw new Error('주소에는 띄어쓰기가 들어갈 수 없습니다')
    changeConfig((c) => { c.runners[host] = { name } })
    hosts.connection(host)
    return host
  }
  function link(dir, host, remoteDir) {
    if (!config().runners[host]) throw new Error('더하지 않은 컴퓨터입니다')
    changeConfig((c) => {
      if (remoteDir) c.links[dir] = { ...c.links[dir], [host]: String(remoteDir) }
      else if (c.links[dir]) delete c.links[dir][host]
    })
    scheduleSync()
  }
  function remove(host) {
    changeConfig((c) => {
      delete c.runners[host]
      for (const map of Object.values(c.links)) delete map[host]
    })
  }
  // 그 컴퓨터가 공유한 작업 공간(연결할 폴더를 고를 때). 막 더했으면 붙을 때까지 잠깐 기다린다.
  async function remoteSpaces(host) {
    if (!config().runners[host]) throw new Error('더하지 않은 컴퓨터입니다')
    await conn(host).ready(8000)
    return (await conn(host).callWithin(CALL_TIMEOUT, 'spaces')).map(({ path: dir, name }) => ({ path: dir, name }))
  }

  // A의 세션 목록에 B의 세션을 더한다. B가 꺼져 있으면 A에 보관한 카드로 보인다.
  async function mergeList(dir, local) {
    const epics = readEpics(epicsDir(path.join(core.dataDir, 'epics'), dir))
    const sessions = [...local.sessions]
    const tabs = { ...local.tabs }
    for (const [host, remoteDir] of linksOf(dir)) {
      const runner = { runner: nameOf(host), host }
      let remote = null
      if (connected(host)) remote = await callOn(host, 'sessions:list', remoteDir).catch(() => null)
      if (remote) {
        remember(dir, host, remoteDir, remote.sessions)
        // 카드 수는 A에 보관한 카드로 센다(A에서 누른 읽음이 B에 아직 안 닿았을 수 있다).
        for (const s of remote.sessions) sessions.push({ ...s, ...countCards(s.id), ...runner, epic: epics.sessions[s.id] ?? null })
        for (const [id, tab] of Object.entries(remote.tabs ?? {})) tabs[proxy(host, Number(id), dir)] = tab
      } else {
        for (const [id, r] of Object.entries(records)) {
          if (r.space !== dir || r.host !== host || !r.open) continue
          sessions.push({ id, title: r.title, updatedAt: r.updatedAt, ...countCards(id), ...runner, offline: true, epic: epics.sessions[id] ?? null })
        }
      }
    }
    sessions.sort((a, b) => RANK(a) - RANK(b))
    return { ...local, sessions, tabs }
  }

  function countCards(session) {
    let cards = []
    try { cards = readCards(core.boardsDir, session) } catch {}
    const count = (f) => cards.filter(f).length
    return {
      waiting: count((c) => c.status === 'waiting'), working: count((c) => c.status === 'working'), done: count((c) => c.status === 'done'),
      decisions: count((c) => c.status === 'needs_decision'), unread: count((c) => c.status === 'done' && !c.read),
    }
  }

  // B가 보여 준 세션을 적어 둔다. 목록에서 빠진(닫힌) 세션은 open을 끈다.
  function remember(space, host, dir, sessions) {
    let changed = false
    const seen = new Set()
    for (const s of sessions) {
      seen.add(s.id)
      const next = { space, host, dir, open: true, title: s.title, updatedAt: s.updatedAt }
      if (JSON.stringify(records[s.id]) !== JSON.stringify(next)) { records[s.id] = next; changed = true }
    }
    for (const [id, r] of Object.entries(records)) {
      if (r.space === space && r.host === host && r.open && !seen.has(id)) { r.open = false; changed = true }
    }
    if (changed) saveRecords()
  }

  // ── 보관 ── B의 카드와 대화 기록을 A로 받아 둔다.
  let syncTimer = null
  let syncing = null
  function scheduleSync() {
    clearTimeout(syncTimer)
    syncTimer = setTimeout(() => { syncing = (syncing ?? Promise.resolve()).then(sync).catch((err) => log(`실행 위치 보관 실패: ${err.message}`)).finally(() => { syncing = null }) }, SYNC_DELAY)
  }

  async function sync() {
    let changed = false
    for (const [space, links] of Object.entries(config().links)) {
      for (const [host, remoteDir] of Object.entries(links)) {
        if (!config().runners[host] || !connected(host)) continue
        const remote = await callOn(host, 'sessions:list', remoteDir)
        remember(space, host, remoteDir, remote.sessions)
        for (const s of remote.sessions) {
          changed = (await keepCards(host, remoteDir, s.id)) || changed
          await keepTranscript(host, remoteDir, s.id).catch((err) => log(`대화 기록을 받지 못했습니다: ${s.id} ${err.message}`))
        }
      }
    }
    if (changed) onChanged()
  }

  // 읽음은 A(휴대폰)에서 누른 것이 B에 아직 안 닿았을 수 있어, A에서 읽은 완료 카드는 읽음을 유지한다.
  async function keepCards(host, dir, session) {
    const cards = await callOn(host, 'board:load', dir, session)
    if (!Array.isArray(cards)) return false
    return changeCards(core.boardsDir, session, (mine) => {
      const read = new Set(mine.filter((c) => c.status === 'done' && c.read).map((c) => c.id))
      const next = cards.map((c) => (c.status === 'done' && read.has(c.id) ? { ...c, read: true } : c))
      if (JSON.stringify(next) === JSON.stringify(mine)) return false
      mine.splice(0, mine.length, ...next)
      return true
    })
  }

  async function keepTranscript(host, dir, session) {
    if (!/^[\w-]+$/.test(session)) return
    const file = path.join(transcriptsDir, `${session}.jsonl`)
    fs.mkdirSync(transcriptsDir, { recursive: true })
    let have = 0
    try { have = fs.statSync(file).size } catch {}
    for (;;) {
      const part = await callOn(host, 'sessions:transcript', dir, session, have)
      if (part.size < have) { fs.truncateSync(file, 0); have = 0; continue } // B의 기록이 새로 쓰였다
      if (!part.data) return
      const bytes = Buffer.from(part.data, 'base64')
      fs.appendFileSync(file, bytes, { mode: 0o600 })
      have += bytes.length
      if (have >= part.size) return
    }
  }

  // ── 요청 중계 ──
  // 중계할 요청이면 결과를, 아니면 undefined(hosting.js가 평소대로 처리)를 돌려준다.
  async function call(method, params, client) {
    const [dir, session] = params
    if (method === 'sessions:new' && params[2]) return newSession(dir, params[2])
    if (method.startsWith('terminal:') && proxies.has(params[0])) {
      if (!core.isShared(proxies.get(params[0]).space)) throw new Error('공유한 작업 공간의 터미널이 아닙니다')
      return terminalCall(method, params)
    }
    const record = typeof session === 'string' && ownerOf(dir, session)
    if (!record) return undefined
    const on = (m, ...rest) => callOn(record.host, m, record.dir, session, ...rest)
    switch (method) {
      case 'board:load': return readCards(core.boardsDir, session)
      case 'board:read': case 'board:read-all': {
        const result = await core.handlers[method](dir, session, ...params.slice(2))
        on(method, ...params.slice(2)).catch(() => {}) // B가 꺼져 있어도 A에는 남는다(다음 보관 때 유지)
        return result ?? null // undefined는 '중계하지 않음'이라는 뜻이다
      }
      case 'sessions:open': return proxy(record.host, await on('sessions:open'), dir)
      case 'sessions:close': case 'sessions:rename-session':
      case 'board:answer': case 'board:follow-up': case 'board:add-task': case 'board:add-request': case 'board:cancel': {
        const result = await on(method, ...params.slice(2))
        scheduleSync()
        return result ?? null
      }
      default: return undefined
    }
  }

  async function newSession(dir, host) {
    const remoteDir = config().links[dir]?.[host]
    if (!remoteDir) throw new Error('이 작업 공간에 연결된 컴퓨터가 아닙니다')
    const id = await callOn(host, 'sessions:new', remoteDir, '')
    scheduleSync()
    return proxy(host, id, dir)
  }

  // 작업 공간을 열 때 붙일 터미널에 B에서 도는 것을 더한다.
  async function liveTabs(dir) {
    const tabs = []
    for (const [host, remoteDir] of linksOf(dir)) {
      if (!connected(host)) continue
      const remote = await callOn(host, 'tabs:live', remoteDir).catch(() => [])
      for (const tab of remote) tabs.push({ ...tab, attach: proxy(host, tab.attach, dir) })
    }
    return tabs
  }

  function terminalCall(method, [number, ...rest]) {
    const { host, id } = proxies.get(number)
    if (method === 'terminal:size') return screens.size(number) ?? null
    if (method === 'terminal:write' || method === 'terminal:resize') {
      conn(host).send(method, id, ...rest)
      return null
    }
    return callOn(host, method, id, ...rest).then((r) => r ?? null)
  }

  // 기기가 중계 터미널을 보기 시작한다. B에는 처음 한 번만 구독하고, 화면은 A가 따라 그려 둔다.
  async function subscribe(client, number) {
    const target = proxies.get(number)
    if (!target) return null
    if (!core.isShared(target.space)) throw new Error('공유한 작업 공간의 터미널이 아닙니다')
    if (!screens.has(number)) {
      const snapshot = await hosts.subscribe(terminalKey(target.host, target.id))
      if (!snapshot) return null
      screens.open(number, snapshot)
    }
    client.subs.add(number)
    return { terminal: number, ...await screens.snapshot(number) }
  }

  // 새로 알게 된 작업 공간 연결을 맞춘다(CLI가 runners.json을 바꿨을 때).
  function reload() {
    for (const host of Object.keys(config().runners)) hosts.connection(host)
    scheduleSync()
  }

  core.setRemoteSpaces?.((session) => records[session]?.space ?? null)
  reload()

  return {
    call, subscribe, list, add, link, remove, remoteSpaces, mergeList, liveTabs, hasLinks, sync, reload, changeConfig, config,
    isProxy: (id) => proxies.has(id),
    pair: (code, name) => hosts.pair(code, name),
    close: () => { clearTimeout(syncTimer); hosts.close() },
  }
}

module.exports = { createRunners, runnerStore }
