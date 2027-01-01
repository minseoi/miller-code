const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { readCards, changeCards } = require('../plugin/board')
const { createRunners, runnerStore } = require('../src/runners')

// B(다른 컴퓨터)를 흉내 낸다: 세션 하나, 카드, 대화 기록. online을 끄면 연결이 끊긴 것으로 보인다.
function fakeB() {
  const b = {
    online: true,
    cards: [{ id: 'c1', status: 'done', title: '끝난 일' }],
    transcript: Buffer.from('{"a":1}\n'),
    calls: [],
    send: null,
  }
  b.createHosts = (send) => {
    b.send = send
    const connection = {
      callWithin: (_t, method, ...params) => {
        b.calls.push([method, ...params])
        if (method === 'sessions:list') return Promise.resolve({ sessions: [{ id: 's1', title: 'B 세션', updatedAt: 1, done: 1, unread: 1 }], tabs: { 7: { session: 's1', title: 'B 세션' } } })
        if (method === 'board:load') return Promise.resolve(b.cards)
        if (method === 'sessions:transcript') {
          const from = params[2]
          return Promise.resolve({ size: b.transcript.length, from, data: b.transcript.subarray(from).toString('base64') })
        }
        if (method === 'sessions:open') return Promise.resolve(7)
        return Promise.resolve(null)
      },
      send: (method, ...params) => b.calls.push([method, ...params]),
    }
    return {
      connection: () => connection,
      status: () => ({ 'desk': { status: b.online ? 'connected' : 'disconnected' } }),
      subscribe: async () => ({ data: 'hello', cols: 80, rows: 24 }),
      pair: async () => ({}),
      close: () => {},
    }
  }
  return b
}

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-runners-'))
  t.after(() => fs.rmSync(dataDir, { recursive: true }))
  runnerStore(dataDir).changeConfig((c) => { c.runners.desk = { name: '데스크톱' }; c.links['/a'] = { desk: '/b' } })
  const boardsDir = path.join(dataDir, 'boards')
  const core = {
    dataDir, boardsDir,
    isShared: (dir) => dir === '/a',
    handlers: { 'board:read-all': (_dir, session) => changeCards(boardsDir, session, (cards) => { for (const c of cards) if (c.status === 'done') c.read = true }) },
  }
  const b = fakeB()
  const pushed = []
  const runners = createRunners(core, { createHosts: b.createHosts, push: (filter, message) => pushed.push(message) })
  t.after(() => runners.close())
  return { dataDir, boardsDir, runners, b, pushed }
}

const local = { folder: 'a', sessions: [], tabs: {}, epics: [] }

test('B의 세션을 A 목록에 더하고, 카드와 대화 기록을 A에 보관한다', async (t) => {
  const { dataDir, boardsDir, runners } = setup(t)
  const list = await runners.mergeList('/a', local)
  assert.deepStrictEqual(list.sessions.map((s) => [s.id, s.runner, s.unread]), [['s1', '데스크톱', 0]]) // 아직 보관 전이라 A 카드로 세면 0
  await runners.sync()
  assert.deepStrictEqual(readCards(boardsDir, 's1').map((c) => c.id), ['c1'])
  assert.strictEqual(fs.readFileSync(path.join(dataDir, 'remote-sessions', 's1.jsonl'), 'utf8'), '{"a":1}\n')
  assert.strictEqual((await runners.mergeList('/a', local)).sessions[0].unread, 1)
  // B의 탭은 중계 번호로 바뀐다
  const [proxy] = Object.keys(list.tabs).map(Number)
  assert.ok(proxy >= 8e15)
})

test('B가 꺼져도 보관한 카드로 보이고, A에서 누른 읽음은 B를 다시 받아도 남는다', async (t) => {
  const { boardsDir, runners, b } = setup(t)
  await runners.mergeList('/a', local)
  await runners.sync()
  b.online = false
  const offline = await runners.mergeList('/a', local)
  assert.deepStrictEqual(offline.sessions.map((s) => [s.id, s.offline, s.unread]), [['s1', true, 1]])
  assert.deepStrictEqual(await runners.call('board:load', ['/a', 's1']), readCards(boardsDir, 's1'))
  await runners.call('board:read-all', ['/a', 's1'])
  await assert.rejects(runners.call('board:follow-up', ['/a', 's1', 'c1', '더']), /데스크톱에 연결되어 있지 않습니다/)
  b.online = true
  await runners.sync()
  assert.strictEqual(readCards(boardsDir, 's1')[0].read, true)
})

test('세션 열기와 터미널 입력을 B로 보내고, 출력은 A의 중계 번호로 기기에 전한다', async (t) => {
  const { runners, b, pushed } = setup(t)
  await runners.mergeList('/a', local)
  const proxy = await runners.call('sessions:open', ['/a', 's1'])
  assert.ok(runners.isProxy(proxy))
  const client = { subs: new Set() }
  const snapshot = await runners.subscribe(client, proxy)
  assert.match(snapshot.data, /hello/)
  await runners.call('terminal:write', [proxy, 'ls\r', 'phone'])
  assert.deepStrictEqual(b.calls.at(-1), ['terminal:write', 7, 'ls\r', 'phone'])
  b.send('terminal:data', 'miller://desk#7', 'out')
  assert.deepStrictEqual(pushed.at(-1), { event: 'output', terminal: proxy, data: 'out', seq: 2 })
  // 터미널이 아닌 알림이 와도 죽지 않는다
  b.send('hosts:notice', 'desk', '알림')
  // 다른 작업 공간의 세션은 중계하지 않는다
  assert.strictEqual(await runners.call('board:load', ['/other', 's1']), undefined)
})
