// 데스크톱 화면(src/ui)과 휴대폰 앱(mobile)이 같이 쓰는 작업보드 모양과 규칙
export type Status = 'needs_decision' | 'waiting' | 'working' | 'done'
// details: 선택지마다 고르면 어떻게 되는지(같은 순서)
export type Question = { question: string; options: string[]; details?: string[]; multi?: boolean }
export type Card = {
  id: string
  status: Status
  title: string
  body?: string
  steps?: { text: string; done: boolean }[] // 예전 카드에 남은 것. 화면에 보이지 않는다
  question?: string
  questions?: Question[]
  options?: string[]
  details?: string[] // options마다 고르면 어떻게 되는지
  context?: string // 결정에 필요한 배경(마크다운): 무엇을 하다 왜 멈췄는지, 알아낸 것, 선택지의 차이
  answer?: string
  result?: string
  read?: boolean
  parent?: string // 이 카드가 이어 받은 완료 카드
  followUps?: string[] // 이 카드에서 이어진 추가 작업 카드
  additions?: string[] // 사용자가 나중에 보충한 요청
  plan?: string // Claude가 작업 중으로 옮기며 적은 작업 계획
}
export type Session = { id: string; title: string; updatedAt: number; waiting: number; working: number; done: number; decisions: number; unread: number; epic?: string | null
  // 다른 컴퓨터(실행 위치)에서 도는 세션: 그 컴퓨터 이름, 꺼져 있으면 offline(보관한 카드로 보인다)
  runner?: string; offline?: boolean }
export type Epic = { id: string; title: string; closed?: boolean }

// 표시 순서대로
export const STATUSES: [Status, string][] = [['needs_decision', '결정 필요'], ['waiting', '대기'], ['working', '작업 중'], ['done', '완료']]
export const cardNumber = (card: Card) => `#${card.id.slice(1)}`
// 질문이 하나뿐인 카드는 question/options에 적힌다.
export const cardQuestions = (card: Card): Question[] => card.questions ?? [{ question: card.question ?? '', options: card.options ?? [], details: card.details }]

// 번호(#3), 제목, 본문, 질문, 답, 결과, 단계에서 찾는다. query는 소문자로 넘긴다.
export const cardMatches = (card: Card, query: string) =>
  !query || [cardNumber(card), card.title, card.body, card.question, card.answer, card.result]
    .some((t) => t?.toLowerCase().includes(query))

// 터미널은 앱 테마와 상관없이 늘 같은 색이다. 셸과 Claude가 어두운 배경을 기준으로 색을 고른다.
export const TERMINAL_THEME = { background: '#161412', foreground: '#e9e2d8', cursor: '#eda65a', selectionBackground: '#4a3f33' }

// 작업 공간의 세션을 돌릴 수 있는 컴퓨터들. self는 작업 공간이 있는 컴퓨터(기본 실행 위치)
export type Runners = { self: string; runners: { host: string; name: string; dir: string | null; status: 'connected' | 'connecting' | 'disconnected' }[] }
