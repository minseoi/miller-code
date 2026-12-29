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

// 화면(core), 훅, MCP 서버가 같은 파일을 읽고 바꿔 쓴다(에픽 파일도 이 잠금을 쓴다). 겹치면 한쪽이 쓴 것이 사라지므로 잠금 파일로 차례를 정한다.
// 잠금은 O_EXCL로 만든 '<파일>.lock'이다. 잡혀 있으면 잠깐씩 기다리고, STALE_LOCK보다 오래된 잠금은
// 죽은 프로세스가 남긴 것으로 보고 치운다. 모두 동기라 훅처럼 짧게 도는 프로세스에서도 그대로 쓴다.
const STALE_LOCK = 2000
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
function lock(file) {
  const name = `${file}.lock`
  for (let tries = 0; ; tries++) {
    try {
      fs.closeSync(fs.openSync(name, 'wx', 0o600))
      return () => fs.rmSync(name, { force: true })
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
    try {
      if (Date.now() - fs.statSync(name).mtimeMs > STALE_LOCK) fs.rmSync(name, { force: true })
    } catch {}
    nap(Math.min(2 + tries, 20))
  }
}

function changeCards(dir, session, change) {
  const file = boardFile(dir, session)
  fs.mkdirSync(dir, { recursive: true })
  const unlock = lock(file)
  try {
    const cards = readCards(dir, session)
    const result = change(cards)
    fs.writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(cards), { mode: 0o600 })
    fs.renameSync(`${file}.${process.pid}.tmp`, file)
    return result
  } finally {
    unlock()
  }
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

module.exports = { STATUSES, lock, readCards, changeCards, addCard, toTop, terminalFile }
