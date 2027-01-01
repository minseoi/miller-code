// 개발용 가짜 호스트. `npm run web`(개발 서버)에서만 호스트 목록에 '데모'로 나타난다.
// 실제 호스트처럼 채널로 요청을 받아 메모리의 작업 공간·세션·카드로 답한다. 바꾼 내용은 새로고침하면 처음으로 돌아간다.
// 릴리스 빌드(__DEV__가 false)에서는 remote.ts가 이 파일을 부르지 않는다.
import type { Card, Epic, Runners, Session } from '../../shared/board'
import type { RawChannel } from '../../shared/e2ee'
import type { GitState } from '../../shared/git'

const SPACE = '/demo/miller-code'
let demoAccounts = [
  { id: 'a', email: 'demo@example.com', name: '데모', organization: null, plan: 'Max 5x', current: true },
  { id: 'b', email: 'work@example.com', name: '회사', organization: null, plan: 'Pro', current: false },
]
const now = Date.now()
const minutes = (n: number) => now - n * 60_000

type DemoSession = { id: string; title: string; updatedAt: number; epic: string | null; cards: Card[]; terminal: number | null; runner?: string }

function initial() {
  const epics: Epic[] = [{ id: 'e1', title: '모바일 웹앱' }, { id: 'e2', title: '지난 작업', closed: true }]
  const sessions: DemoSession[] = [
    {
      id: 'demo-1', title: '카드 상세에 추가 작업 넣기', updatedAt: minutes(2), epic: 'e1', terminal: 1,
      cards: [
        { id: 'c1', status: 'done', title: '추가 작업 버튼 만들기', body: '완료한 카드 안에 텍스트 영역이랑 추가 작업 버튼 만들어줘.', result: '## 바꾼 것\n- 완료 카드 상세에 **추가 작업** 입력칸과 버튼\n- 보내면 원래 카드와 *이어진* 새 카드가 생김\n  1. 훅이 `#1 추가 작업:`을 알아본다\n  2. 두 카드에 서로 링크를 단다\n\n## 확인\n- [x] `npm test` 통과\n- [ ] 실제 휴대폰\n\n> 커밋은 하지 않았다.\n\n| 파일 | 바꾼 것 |\n|---|---|\n| hook.js | 추가 작업 알아보기 |\n| Board.tsx | 입력칸·버튼 |\n\n```sh\nnpm test\n```\n\n자세한 건 [README](https://github.com/minseoi/miller-code)를 보세요. ~~옛 방식~~', followUps: ['c3'] },
        { id: 'c2', status: 'needs_decision', title: '추가 작업을 어떻게 담을지', body: '추가 작업은 그 블럭 안에서 해결할지, 새 블럭을 만들지 고민이다', question: '완료 카드에서 추가 작업을 보내면 어떻게 담을까?', options: ['A: 새 카드를 만들고 원래 카드와 링크(추천)', 'B: 같은 카드를 다시 작업 중으로'], context: '완료 카드 상세에 **추가 작업** 입력칸을 넣는 중입니다. 보낸 내용을 어디에 담을지에 따라 보드 모양이 달라져서 멈췄습니다.\n\n- 지금은 완료 카드가 결과만 보여 주고 다시 열 수 없습니다.\n- 추가 작업은 보통 원래 일보다 작습니다.', details: ['원래 결과는 그대로 남고, 새 카드에 "이어 받은 작업" 링크가 붙습니다. 카드가 늘어납니다.', '카드가 늘지 않지만 앞의 결과가 새 결과로 덮여 사라집니다.'] },
        { id: 'c3', status: 'working', title: '버튼 색도 바꾸기', body: '색도 바꿔줘', parent: 'c1', plan: '버튼 색을 테마의 강조색으로 바꾼다.\n데스크톱과 모바일 둘 다 맞춘다.' },
        { id: 'c4', status: 'waiting', title: '세션 목록 배지 정리', body: '작업 중일 때만 "n개 작업중..."을 띄우자' },
      ],
    },
    {
      id: 'demo-2', title: '알림 방법 정리', updatedAt: minutes(45), epic: 'e1', terminal: null, runner: '데스크톱',
      cards: [{ id: 'c1', status: 'done', title: '플랫폼별 알림 방법', body: '데스크탑, 맥, 웹앱에서 알림 보여주는 방법 정리해줘', result: '데스크톱은 Electron Notification, 웹앱은 Web Push가 필요하다.' }],
    },
    {
      id: 'demo-3', title: '확대 막기', updatedAt: minutes(300), epic: null, terminal: null,
      cards: [{ id: 'c1', status: 'done', title: '입력할 때 확대 막기', result: 'viewport에 maximum-scale=1을 넣었다.', read: true }],
    },
    {
      id: 'demo-4', title: '예전 정리 작업', updatedAt: minutes(5000), epic: 'e2', terminal: null,
      cards: [],
    },
  ]
  const runners: Runners['runners'] = [{ host: 'desktop', name: '데스크톱', dir: 'C:/src/miller-code', status: 'connected' }]
  return { epics, sessions, runners, nextTerminal: 2, nextEpic: 3 }
}

const FILES: Record<string, { name: string; dir: boolean }[]> = {
  '': [{ name: 'mobile', dir: true }, { name: 'src', dir: true }, { name: '.gitignore', dir: false }, { name: 'README.md', dir: false }, { name: 'icon.png', dir: false }, { name: 'package.json', dir: false }, { name: 'release.zip', dir: false }],
  mobile: [{ name: 'src', dir: true }, { name: 'package.json', dir: false }],
  'mobile/src': [{ name: 'demo.ts', dir: false }, { name: 'remote.ts', dir: false }, { name: 'theme.ts', dir: false }],
  src: [{ name: 'main.js', dir: false }, { name: 'core.js', dir: false }],
}

const GIT: GitState = {
  branch: 'main', upstream: 'origin/main', ahead: 1, behind: 2,
  files: [
    { path: 'mobile/src/demo.ts', index: '?', work: '?', staged: false, unstaged: true },
    { path: 'mobile/src/remote.ts', index: ' ', work: 'M', staged: false, unstaged: true },
    { path: 'README.md', index: 'M', work: ' ', staged: true, unstaged: false },
  ],
  commits: [
    {"hash":"a1b2c3d","subject":"feat: 완료 카드에 추가 작업을 보낸다","author":"demo","time":minutes(30),"refs":["HEAD -> main"],"column":0,"top":[],"pass":[],"bottom":[0],"stub":null,"dashed":false},
    {"hash":"m9n8b7v","subject":"Merge branch 'graph-lanes'","author":"demo","time":minutes(60),"refs":["origin/main"],"column":0,"top":[0],"pass":[],"bottom":[0,1],"stub":null,"dashed":false},
    {"hash":"f6g7h8i","subject":"feat: 휴대폰 그래프에 브랜치 레인을 그린다","author":"demo","time":minutes(80),"refs":["graph-lanes"],"column":1,"top":[1],"pass":[0],"bottom":[1],"stub":2,"dashed":false},
    {"hash":"b2c3d4e","subject":"fix: 그래프 점선을 최신 커밋까지만 그린다","author":"demo","time":minutes(90),"refs":[],"column":0,"top":[0],"pass":[1],"bottom":[0],"stub":null,"dashed":false},
    {"hash":"e5f6g7h","subject":"refactor: 레인 색을 나눠 쓴다","author":"demo","time":minutes(200),"refs":[],"column":1,"top":[1],"pass":[0],"bottom":[0],"stub":null,"dashed":false},
    {"hash":"c3d4e5f","subject":"feat: 새 세션을 터미널 탭으로 연다","author":"demo","time":minutes(600),"refs":["tag: v0.1.0"],"column":0,"top":[0],"pass":[],"bottom":[],"stub":null,"dashed":false},
  ],
  more: false,
  branches: { local: ['main', 'graph-lanes', 'mobile-branch-picker', 'fix/terminal-select'], remote: ['origin/main', 'origin/graph-lanes', 'origin/release/v0.1'] },
}

const EPIC_DOC = `# 모바일 웹앱

## 목표
휴대폰에서 보드를 보고 답하고, 터미널을 잠깐 만질 수 있게 한다. 코드 편집은 하지 않는다.

## 구조
- 화면은 Expo Router 웹앱(mobile/)이고, 호스트와 WebSocket 하나로 이야기한다.
- 새로고침은 'changed' 알림, 다시 연결, 앱으로 돌아올 때, 당겨서 새로고침에만 한다. **폴링하지 않는다.**

## 함정
- iOS는 사용자 동작 없이 넣은 방문 기록을 뒤로 가기에서 건너뛴다.
- \`mobile/dist\`는 실제로 내려 주는 웹앱이라 확인용으로 빌드하지 않는다.

## 해봤는데 안 된 것
- 알림으로 열 때 방문 기록을 여러 겹 쌓기: 첫 화면에서도 뒤로 가기가 되어 되돌렸다.
`

const TERMINAL_TEXT = '\x1b[1m데모 터미널\x1b[0m\r\n\r\n이 화면은 가짜 데이터입니다. 입력하면 그대로 다시 보여 줍니다.\r\n\r\n> '

export function openDemo(channelOf: (send: (text: string) => void, close: () => void) => RawChannel) {
  let state = initial()
  let git = GIT
  const channel = channelOf((text) => setTimeout(() => receive(text), 30), () => setTimeout(() => channel.closed(), 0))
  const push = (message: object) => setTimeout(() => channel.deliver(JSON.stringify(message)), 30)
  const changed = () => push({ event: 'changed' })

  const sessionOf = (id: string) => {
    const found = state.sessions.find((s) => s.id === id)
    if (!found) throw new Error('없는 세션입니다')
    return found
  }
  const cardOf = (session: string, id: string) => {
    const card = sessionOf(session).cards.find((c) => c.id === id)
    if (!card) throw new Error('없는 카드입니다')
    return card
  }
  const addCard = (session: DemoSession, card: Omit<Card, 'id'>) => {
    const id = `c${Math.max(0, ...session.cards.map((c) => Number(c.id.slice(1)))) + 1}`
    session.cards.push({ id, ...card })
    return id
  }
  const count = (cards: Card[], status: Card['status']) => cards.filter((c) => c.status === status).length
  const summary = (s: DemoSession): Session => ({
    id: s.id, title: s.title, updatedAt: s.updatedAt, epic: s.epic, ...(s.runner && { runner: s.runner }),
    waiting: count(s.cards, 'waiting'), working: count(s.cards, 'working'), done: count(s.cards, 'done'),
    decisions: count(s.cards, 'needs_decision'), unread: s.cards.filter((c) => c.status === 'done' && !c.read).length,
  })
  const tabs = () => Object.fromEntries(state.sessions.filter((s) => s.terminal !== null).map((s) => [s.terminal, { session: s.id, title: s.title }]))

  const handlers: Record<string, (...params: any[]) => unknown> = {
    hello: () => ({ protocol: 2, name: '데모' }),
    ping: () => true,
    spaces: () => {
      const all = state.sessions.map(summary)
      return [{ path: SPACE, name: 'miller-code (데모)', decisions: all.reduce((n, s) => n + s.decisions, 0), unread: all.reduce((n, s) => n + s.unread, 0) }]
    },
    'sessions:list': () => ({ folder: SPACE, sessions: state.sessions.map(summary).sort((a, b) => b.updatedAt - a.updatedAt), epics: state.epics, tabs: tabs() }),
    'claude:accounts': (action: string = 'list', id?: string) => {
      if (action === 'use') demoAccounts = demoAccounts.map((a) => ({ ...a, current: a.id === id }))
      if (action === 'remove') demoAccounts = demoAccounts.filter((a) => a.id !== id)
      if (action === 'login') return { login: 'l1', url: 'https://claude.ai/oauth/authorize?demo=1' }
      if (action === 'login-code') demoAccounts = [...demoAccounts.map((a) => a), { id: 'c' + demoAccounts.length, email: 'new@example.com', name: '새 계정', organization: null, plan: 'Pro', current: false }]
      return { accounts: demoAccounts, currentSaved: true, loggedIn: true }
    },
    'claude:account': () => ({ account: { email: 'demo@example.com', name: '데모', organization: null, plan: 'Max 5x' }, usage: { session: { used: 34, resetsAt: new Date(Date.now() + 2.2 * 3600e3).toISOString() }, week: { used: 86, resetsAt: new Date(Date.now() + 3 * 86400e3).toISOString() }, weekOpus: null, weekSonnet: null }, error: '' }),
    // 실제 호스트처럼 터미널이 끝날 때까지 잠깐 걸린다
    'sessions:close': async (_space: string, id: string) => { await new Promise((r) => setTimeout(r, 1500)); state.sessions = state.sessions.filter((s) => s.id !== id) },
    'runners:list': () => ({ self: 'server', runners: state.runners }),
    'runners:spaces': () => [{ path: 'C:/src/miller-code', name: 'miller-code' }, { path: 'C:/src/game', name: 'game' }],
    'runners:link': (_space: string, host: string, dir: string | null) => { state.runners = state.runners.map((r) => (r.host === host ? { ...r, dir } : r)) },
    'runners:add': (_space: string, target: string, name: string) => { state.runners.push({ host: target, name, dir: null, status: 'connected' }); return target },
    'runners:remove': (_space: string, host: string) => { state.runners = state.runners.filter((r) => r.host !== host) },
    'sessions:new': (_space: string, epic: string | null, runner?: string) => {
      const terminal = state.nextTerminal++
      state.sessions.push({ id: `demo-new-${terminal}`, title: '새 세션', updatedAt: Date.now(), epic: epic ?? null, cards: [], terminal, ...(runner && { runner: '데스크톱' }) })
      return terminal
    },
    'sessions:open': (_space: string, session: string) => {
      const s = sessionOf(session)
      s.terminal ??= state.nextTerminal++
      return s.terminal
    },
    'sessions:rename-session': (_space: string, session: string, title: string) => { sessionOf(session).title = title },
    'epics:read': (_space: string, id: string) => (id === 'e1' ? EPIC_DOC : ''),
    'epics:add': (_space: string, title: string) => { state.epics.push({ id: `e${state.nextEpic++}`, title }) },
    'epics:rename': (_space: string, id: string, title: string) => { const epic = state.epics.find((e) => e.id === id); if (epic) epic.title = title },
    'board:load': (_space: string, session: string) => sessionOf(session).cards,
    'board:read-all': (_space: string, session: string) => { for (const c of sessionOf(session).cards) if (c.status === 'done') c.read = true },
    'board:read': (_space: string, session: string, id: string) => { cardOf(session, id).read = true },
    'board:answer': (_space: string, session: string, id: string, picks: number[][], texts: string[]) => {
      const card = cardOf(session, id)
      card.answer = [...(picks[0] ?? []).map((n) => card.options?.[n]), texts[0]].filter(Boolean).join(', ')
      card.status = 'working'
    },
    'board:follow-up': (_space: string, session: string, id: string, text: string) => {
      if (!text.trim()) throw new Error('추가할 작업을 적어 주세요')
      const s = sessionOf(session)
      const parent = cardOf(session, id)
      if (parent.status !== 'done') throw new Error('완료된 카드가 아닙니다')
      const child = addCard(s, { status: 'working', title: text.trim().split('\n')[0].slice(0, 60), body: text.trim(), parent: parent.id })
      parent.followUps = [...(parent.followUps ?? []), child]
    },
    'board:add-task': (_space: string, session: string, text: string) => {
      if (!text.trim()) throw new Error('할 작업을 적어 주세요')
      const s = sessionOf(session)
      const busy = s.cards.some((c) => c.status === 'working')
      addCard(s, { status: busy ? 'waiting' : 'working', title: text.trim().split('\n')[0].slice(0, 60), body: text.trim() })
    },
    'board:add-request': (_space: string, session: string, id: string, text: string) => {
      if (!text.trim()) throw new Error('보충할 내용을 적어 주세요')
      const card = cardOf(session, id)
      card.additions = [...(card.additions ?? []), text.trim()]
    },
    'board:cancel': (_space: string, session: string, id: string) => {
      const s = sessionOf(session)
      s.cards = s.cards.filter((c) => c.id !== id)
      for (const c of s.cards) if (c.followUps) c.followUps = c.followUps.filter((f) => f !== id)
    },
    'files:list': (_space: string, dirs: string[]) => Object.fromEntries(dirs.map((d) => [d, FILES[d] ?? []])),
    'files:read': (_space: string, file: string) => ({ value: `# ${file}\n\n데모 파일입니다. 고쳐서 저장해도 새로고침하면 돌아옵니다.\n`, file }),
    'document:save': () => ({}),
    'files:upload': () => 'demo-upload.png',
    'files:create': () => ({}),
    'files:rename': () => ({}),
    'files:trash': () => ({}),
    git: async (_space: string, action: string, name?: string) => {
      if (action === 'load') return { value: git }
      if (action === 'commitFiles') return { value: [{ path: 'mobile/src/demo.ts', state: 'A' }] }
      // 브랜치 바꾸기·만들기와 가져오기·받기·올리기는 잠깐 기다렸다 반영한다
      await new Promise((resolve) => setTimeout(resolve, 600))
      if (action === 'switchTo' && name) git = { ...git, branch: name }
      if (action === 'switchToRemote' && name) {
        const local = name.replace(/^[^/]+\//, '')
        git = { ...git, branch: local, branches: { ...git.branches, local: git.branches.local.includes(local) ? git.branches.local : [...git.branches.local, local] } }
      }
      if (action === 'createBranch' && name) git = { ...git, branch: name, branches: { ...git.branches, local: [...git.branches.local, name] } }
      if (action === 'pull') git = { ...git, behind: 0 }
      if (action === 'push') git = { ...git, ahead: 0 }
      changed()
      return { value: null }
    },
    'terminal:subscribe': (terminal: number) => ({ terminal, data: TERMINAL_TEXT, cols: 60, rows: 20, seq: 0 }),
    'terminal:unsubscribe': () => null,
    'terminal:resize': () => null,
    'terminal:claim': () => null,
    'terminal:write': (terminal: number, data: string) => { push({ event: 'output', terminal, data: data === '\r' ? '\r\n> ' : data }) },
  }

  async function receive(text: string) {
    const { id, method, params } = JSON.parse(text)
    const handler = handlers[method]
    try {
      if (!handler) throw new Error(`데모에서는 아직 안 되는 요청입니다: ${method}`)
      const result = await handler(...(params ?? [])) // 시간이 걸리는 요청(닫기 등)도 흉내 낸다
      push({ id, result: result ?? null })
      if (!['hello', 'ping', 'spaces', 'sessions:list', 'runners:list', 'runners:spaces', 'board:load', 'files:list', 'files:read', 'git', 'terminal:subscribe', 'claude:account', 'claude:accounts'].includes(method)) changed()
    } catch (err) {
      push({ id, error: (err as Error).message })
    }
  }

  return channel
}
