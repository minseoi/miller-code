// 결정에 답하기. Claude 화면에 선택창이 떠 있으면 사람이 누르듯 번호를 누르고, 없으면 답을 메시지로 보낸다.
// screen.lines()는 지금 보이는 줄, screen.press(keys)는 키 입력이다. 창이 없어도(헤드리스) 돈다.
// ponytail: Claude Code 2.1.353의 선택창 모양을 읽는다. 모양이 바뀌면 엉뚱한 답을 넣는 대신 오류를 보여 준다.
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// 제어 문자가 키 입력으로 해석되지 않게 지운다.
const clean = (t) => t.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim()
const pressOn = (screen) => async (keys) => { await screen.press(keys); await sleep(150) }
const pasteOn = (press) => (text) => press(`\x1b[200~${text}\x1b[201~`) // 붙여넣기로 보내야 줄바꿈이 전송으로 처리되지 않는다

// 완료 카드의 추가 작업을 메시지로 보낸다. 훅이 번호를 보고 원래 카드에 잇는 새 카드를 만든다.
async function sendFollowUp(screen, number, typed) {
  const text = clean(typed)
  if (!text) throw new Error('추가할 작업을 적어 주세요')
  const press = pressOn(screen)
  await pasteOn(press)(`${number} 추가 작업: ${text}`)
  await press('\r')
}

// 새 작업을 메시지로 보낸다. 훅이 카드를 만든다(Claude가 바쁘면 대기로 들어간다).
async function sendTask(screen, typed) {
  const text = clean(typed)
  if (!text) throw new Error('할 작업을 적어 주세요')
  const press = pressOn(screen)
  await pasteOn(press)(text)
  await press('\r')
}

// 대기·작업 중 카드에 요청을 보충한다. 훅이 번호를 보고 그 카드에 덧붙인다.
async function sendMore(screen, number, typed) {
  const text = clean(typed)
  if (!text) throw new Error('보충할 내용을 적어 주세요')
  const press = pressOn(screen)
  await pasteOn(press)(`${number} 보충: ${text}`)
  await press('\r')
}

// 작업을 취소한다. 지금 하던 일이면 Esc로 끊고, Claude가 다시 손대지 않게 알린다.
async function sendCancel(screen, number, interrupt) {
  const press = pressOn(screen)
  if (interrupt) {
    await press('\x1b')
    await sleep(500)
  }
  await pasteOn(press)(`${number} 작업 취소`)
  await press('\r')
}

async function sendAnswer(screen, number, questions, picks, typed) {
  const texts = typed.map(clean)
  const press = pressOn(screen)
  const paste = pasteOn(press)
  const rows = () => screen.lines()
  const option = (label, n) => rows().find((r) => r.replace(/^❯\s*/, '').replace(/\[.\]\s+/, '').startsWith(`${n + 1}. ${label.slice(0, 10)}`))
  const checked = (label, n) => /^(❯\s*)?\d+\. \[[^\s\]]\]/.test(option(label, n) ?? '')
  const asking = (q) => rows().some((r) => r.startsWith(q.question.split('\n')[0].slice(0, 10))) && q.options.every(option)
  const until = async (check) => {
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

// Claude의 도구 승인창에 답한다. 승인창은 '1. Yes / 2. Yes, and don't ask again… / N. No…' 모양이고 번호로 고른다.
// 거부는 Esc(승인창의 No와 같다). 직접 쓴 글이 있으면 거부한 뒤 그 글을 메시지로 보낸다.
async function sendPermission(screen, choice, typed) {
  const text = clean(typed)
  const press = pressOn(screen)
  const row = (n) => screen.lines().find((r) => new RegExp(`^(❯\\s*)?${n}\\. Yes\\b`).test(r.trim()))
  if (!row(1)) throw new Error('터미널에 승인창이 보이지 않습니다. 이미 답했거나 Claude가 다른 화면에 있습니다.')
  if (text || choice === '거부') {
    await press('\x1b')
    if (!text) return
    await sleep(500)
    await pasteOn(press)(text)
    return press('\r')
  }
  if (choice === '허용하고 다시 묻지 않기') {
    if (!row(2)) throw new Error('승인창에 다시 묻지 않기가 없습니다. 터미널에서 직접 답해 주세요.')
    return press('2')
  }
  return press('1')
}

// 기기가 보낸 답이 카드의 질문에 맞는지 확인한다. 질문은 기기가 보낸 것 대신 카드에 적힌 것을 쓴다.
function checkAnswer(questions, picks, texts) {
  const valid = Array.isArray(picks) && Array.isArray(texts) && questions.every((q, i) => Array.isArray(picks[i])
    && picks[i].every((n) => Number.isInteger(n) && n >= 0 && n < q.options.length) && typeof (texts[i] ?? '') === 'string')
  if (!valid) throw new Error('잘못된 답입니다')
  return { picks, texts: questions.map((_, i) => texts[i] ?? '') }
}

module.exports = { sendPermission, sendAnswer, sendFollowUp, sendTask, sendMore, sendCancel, checkAnswer }
