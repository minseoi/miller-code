// 결정에 답하기(상세 창과 휴대폰)와 휴대폰 원격 요청
import { cardNumber, cardQuestions, type Question } from '../../shared/board'
import { api, apiIn } from './api'
import { folder, newClaude, openFolder, removeTab, spaces, tabs } from './workspace'

export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

// Claude 화면에 선택창이 떠 있으면 사람이 누르듯 번호를 누르고, 없으면 답을 메시지로 보낸다.
// ponytail: Claude Code 2.1.353의 선택창 모양을 읽는다. 모양이 바뀌면 엉뚱한 답을 넣는 대신 오류를 보여 준다.
export async function sendAnswer(session: string, number: string, questions: Question[], picks: number[][], typed: string[]) {
  const [id, tab] = [...tabs].find(([, t]) => t.session === session) ?? []
  if (!tab) throw new Error('이 대화가 탭에 열려 있지 않아 답을 보낼 수 없습니다.')
  // 제어 문자가 키 입력으로 해석되지 않게 지운다.
  const texts = typed.map((t) => t.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim())
  const paste = (text: string) => press(`\x1b[200~${text}\x1b[201~`) // 붙여넣기로 보내야 줄바꿈이 전송으로 처리되지 않는다
  const press = async (keys: string) => { api.write(id, keys); await sleep(150) }
  const rows = (): string[] => {
    const { active } = tab.term.buffer
    return Array.from({ length: tab.term.rows as number }, (_, i) => active.getLine(active.baseY + i)?.translateToString(true).trim() ?? '').filter(Boolean)
  }
  const option = (label: string, n: number) => rows().find((r) => r.replace(/^❯\s*/, '').replace(/\[.\]\s+/, '').startsWith(`${n + 1}. ${label.slice(0, 10)}`))
  const checked = (label: string, n: number) => /^(❯\s*)?\d+\. \[[^\s\]]\]/.test(option(label, n) ?? '')
  const asking = (q: Question) => rows().some((r) => r.startsWith(q.question.split('\n')[0].slice(0, 10))) && q.options.every(option)
  const until = async (check: () => unknown) => {
    for (let i = 0; i < 30; i++) {
      if (check()) return
      await sleep(100)
    }
    throw new Error('선택창에 답을 넣지 못했습니다. 터미널에서 직접 답해 주세요.')
  }

  const dialog = rows().slice(-3).some((r) => /esc to cancel/i.test(r)) || questions.some((q) => q.options.some((o, n) => option(o, n)?.startsWith('❯')))
  if (!dialog) {
    const chosen = questions.map((q, i) => [...picks[i].map((n) => q.options[n]), texts[i]].filter(Boolean).join(', '))
    // 훅이 이 번호로 어느 카드의 답인지 안다.
    await paste(`${number} 결정: ${questions.length > 1 ? questions.map((q, i) => `\n${q.question} ${chosen[i]}`).join('') : chosen[0]}`)
    return press('\r')
  }
  for (const [i, q] of questions.entries()) {
    await until(() => asking(q))
    const other = q.options.length // 선택지 바로 다음 번호가 직접 입력하는 칸이다
    if (!q.multi) {
      await press(String((texts[i] ? other : picks[i][0]) + 1))
      if (texts[i]) {
        await until(() => option('', other)?.startsWith('❯'))
        await paste(texts[i])
        await press('\r')
      }
      continue
    }
    for (const [n, label] of q.options.entries()) {
      if (checked(label, n) !== picks[i].includes(n)) await press(String(n + 1))
    }
    if (checked('', other) !== !!texts[i]) await press(String(other + 1))
    if (texts[i]) await paste(texts[i])
    const ready = () => rows().some((r) => /^❯\s*(Submit|Next)$/.test(r))
    for (let n = 0; n < q.options.length + 2 && !ready(); n++) await press('\x1b[B')
    await until(ready)
    await press('\r')
  }
  if (questions.length > 1) {
    await until(() => option('Submit answers', 0))
    await press('1')
  }
}

// 휴대폰에서 결정에 답한다. 질문은 휴대폰이 보낸 것 대신 카드에 적힌 것을 쓴다.
async function remoteAnswer(session: string, cardId: string, picks: unknown, texts: unknown) {
  const card = (await api.loadBoard(session)).find((c) => c.id === cardId)
  if (card?.status !== 'needs_decision' || !card.question) throw new Error('결정을 기다리는 카드가 아닙니다')
  const questions = cardQuestions(card)
  const valid = Array.isArray(picks) && Array.isArray(texts) && questions.every((q, i) => Array.isArray(picks[i])
    && picks[i].every((n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) < q.options.length) && typeof (texts[i] ?? '') === 'string')
  if (!valid) throw new Error('잘못된 답입니다')
  await sendAnswer(session, cardNumber(card), questions, picks as number[][], questions.map((_, i) => (texts as string[])[i] ?? ''))
}

// 휴대폰은 목록에 있는 작업 공간만 볼 수 있다.
function knownSpace(path: string) {
  const space = spaces().find((s) => s.path === path)
  if (!space) throw new Error('작업 공간 목록에 없는 폴더입니다')
  return space
}

const remoteMethods: Record<string, (...args: any[]) => unknown> = {
  answer: remoteAnswer,
  // 휴대폰 터미널의 첫 화면. 아직 그리지 않은 출력까지 반영한 뒤 찍는다.
  snapshot: async (id: number) => {
    const t = tabs.get(id)
    if (!t?.serialize) throw new Error('터미널이 없습니다')
    await new Promise((done) => t.term.write('', done))
    return { data: t.serialize.serialize({ scrollback: 1000 }), cols: t.term.cols, rows: t.term.rows }
  },
  // 다른 작업 공간의 세션이면 데스크톱도 그 공간으로 옮겨 연다.
  open: async (session: string, path?: string) => {
    if (!/^[\w-]+$/.test(session)) throw new Error('잘못된 세션 ID입니다')
    if (path && path !== folder() && !await openFolder(knownSpace(path))) throw new Error('작업 공간을 열 수 없습니다')
    return newClaude(undefined, session)
  },
  spaces: async () => {
    const list = spaces()
    const counts = await api.spaceCounts(list.map((s) => s.path))
    return list.map((s, i) => ({ ...s, ...counts[i], current: s.path === folder() }))
  },
  state: (path: string) => apiIn(knownSpace(path).path).listSessions(),
  // 휴대폰이 작업 공간 안에서 무언가 하기 전에 목록에 있는 폴더인지 확인한다.
  space: (path: string) => knownSpace(path).path,
  newSession: async (path: string, epic?: string) => {
    if (path !== folder() && !await openFolder(knownSpace(path))) throw new Error('작업 공간을 열 수 없습니다')
    await newClaude(epic || undefined)
  },
  // 휴대폰에서 닫겠다고 확인했으니 묻지 않고 닫는다.
  closeSession: (session: string) => {
    for (const [id, t] of [...tabs]) {
      if (t.session !== session) continue
      if (t.saved === undefined) api.kill(id)
      removeTab(id)
    }
  },
}
api.onRemoteCall((method: string, args: unknown[]) => {
  if (!Object.hasOwn(remoteMethods, method)) throw new Error('알 수 없는 요청입니다')
  return remoteMethods[method](...args)
})
