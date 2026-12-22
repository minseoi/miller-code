// 세션별 카드 파일. Miller Code 화면, 훅, MCP 서버가 같은 파일을 읽고 쓴다.
const fs = require('node:fs')
const path = require('node:path')

const STATUSES = { needs_decision: '결정 필요', waiting: '대기', working: '작업 중', done: '완료' }

function boardFile(dir, session) {
  if (!/^[\w-]+$/.test(session)) throw new Error('잘못된 세션 ID입니다')
  return path.join(dir, `${session}.json`)
}

function readCards(dir, session) {
  try {
    return JSON.parse(fs.readFileSync(boardFile(dir, session), 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
}

// ponytail: 잠금 없이 읽고 바로 바꿔 쓴다. 두 프로세스가 같은 1ms에 쓰면 한쪽이 사라질 수 있다. 문제가 되면 잠금 파일을 둘 것.
function changeCards(dir, session, change) {
  const cards = readCards(dir, session)
  const result = change(cards)
  const file = boardFile(dir, session)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(cards), { mode: 0o600 })
  fs.renameSync(`${file}.${process.pid}.tmp`, file)
  return result
}

function addCard(cards, card) {
  const id = `c${Math.max(0, ...cards.map((c) => Number(c.id.slice(1)))) + 1}`
  cards.push({ id, ...card })
  return cards.at(-1)
}

// 상태가 바뀐 카드를 배열 끝으로 옮긴다. 칸에는 거꾸로 보이니 맨 위에 온다.
function toTop(cards, card) {
  cards.splice(cards.indexOf(card), 1)
  cards.push(card)
}

// MCP 서버는 세션 ID를 받지 못하므로, 훅이 이 터미널의 현재 세션을 적어 두고 서버가 읽는다.
const terminalFile = (dir, terminal) => path.join(dir, `terminal-${terminal}`)

module.exports = { STATUSES, readCards, changeCards, addCard, toTop, terminalFile }
