// 진단 기록: 메인 프로세스의 경고·오류와 연결 상태 변화를 최근 것만 모아 둔다. 도움말 › 진단 기록에서 보고 복사해 문제를 알릴 때 붙여 넣는다.
// 비밀값(릴레이 비밀값, Claude 토큰)은 넣지 않는다. 남기는 건 상태 이름과 오류 글뿐이다.
const LIMIT = 500
const entries = []

function add(src, msg) {
  entries.push({ t: Date.now(), src, msg: String(msg).slice(0, 2000) })
  if (entries.length > LIMIT) entries.splice(0, entries.length - LIMIT)
}

const text = (args) => args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a) } catch { return String(a) } })())).join(' ')

// console.warn/error는 그대로 찍고 기록에도 남긴다.
function capture() {
  for (const level of ['warn', 'error']) {
    const original = console[level].bind(console)
    console[level] = (...args) => { add(level, text(args)); original(...args) }
  }
}

const time = (t) => new Date(t).toLocaleTimeString('ko-KR', { hour12: false })
const report = (head) => [...head, '', ...entries.map((e) => `${time(e.t)} [${e.src}] ${e.msg}`)].join('\n')

module.exports = { add, capture, report, clear: () => entries.splice(0) }
