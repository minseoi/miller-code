// Claude Code 훅. 지침을 넣고, Claude가 빠뜨린 상태 변경을 잡아 준다.
const fs = require('node:fs')
const path = require('node:path')
const { readCards, changeCards, addCard, toTop, terminalFile } = require('./board')
const { docPath, readEpics, changeEpics, readDoc } = require('./epics')

const { MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: terminal, MILLER_CODE_EPICS: epics, MILLER_CODE_EPIC: tabEpic } = process.env

const GUIDE = `# Miller Code board
You are running inside Miller Code, which shows the user a kanban board for this session. Every user message, including plain questions and chat, automatically becomes a card that starts as "waiting". You keep those cards accurate with update_card.

- When you start on a card, call update_card with status "working", a short title and plan: what you are about to do, in a few short lines. A card cannot be working without a plan: the user reads it to see what is going on. Update the plan if it changes. A plain question you answer at once can go straight to "done".
- When you cannot continue without the user's choice or input, set status "needs_decision" with a question, context, options and details, then ask the user and stop. The user decides from the card alone, so context must say what you were doing and why you stopped, what you found, and what each choice changes; details says for each option what happens and what it costs; mark your recommendation. Do not ask about things you can reasonably decide yourself.
- If your work ends with choices for the user to pick from (drafts, mockups, alternatives such as "A, B or C"), the card is not done: set it to "needs_decision" with those choices as options, what you made in context, and your recommendation marked. Use "done" only when nothing is waiting on the user.
- When the answer is ready or the work is finished and checked, set status "done" with the full result: what you did or found, how you checked it, and anything left for the user, written for the user in markdown the way you would answer them. It is what the user reads on the card, so make it complete on its own, not a one-line summary. When this turn finishes only one card, Miller Code also puts your final reply there if it is longer.
- If one message contains clearly unrelated jobs, add a card for each extra one with create_card and do them one at a time.
- The user sees card c3 as "#3" and may refer to it that way. "#3 결정: ..." is their decision on card c3. Use the same form when you mention a card to them.
- Write card text in the user's language, briefly. Do not narrate board updates in your replies.`

const line = (c) => `- ${c.id} [${c.status}] ${c.title}${c.status === 'needs_decision' && c.question ? ` (question: ${c.question})` : ''}`

function handle(input) {
  const session = input.session_id
  const context = (text) => ({ hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: text } })
  const open = () => readCards(dir, session).filter((c) => c.status !== 'done')

  switch (input.hook_event_name) {
    case 'SessionStart':
    case 'UserPromptSubmit': {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(terminalFile(dir, terminal), session)
      // 중단된 턴(Esc)에서 끝낸 카드에 다음 턴의 응답이 적히지 않게 한다.
      // 턴이 도는 중에 보낸 메시지(Claude Code가 턴 안에 넣어 준다)도 이 훅을 부르니, 그때는 두어야 턴 끝의 응답이 적힌다.
      // 대화 압축(compact)도 SessionStart를 부르지만 턴은 이어지니 두어야 한다.
      const fresh = input.hook_event_name === 'SessionStart' ? input.source !== 'compact' : interrupted(input.transcript_path)
      if (fresh) saveReply(session, '')
      const start = input.hook_event_name === 'SessionStart'
      const lead = start ? GUIDE : cardFor(session, input.prompt ?? '')
      const cards = open()
      // 사용자가 보드에서 직접 옮긴 것도 여기서 Claude에게 전해진다.
      const state = cards.length ? `Open Miller Code cards now (the user may have moved them):\n${cards.map(line).join('\n')}` : ''
      return context([lead, epicNote(session, start), state].filter(Boolean).join('\n\n'))
    }
    case 'PreToolUse': {
      if (input.tool_name.startsWith('mcp__plugin_miller-code_board__')) {
        // 완료로 바꾸는 카드에 표시를 해 둔다. 턴이 끝나면 최종 응답 전문이 결과가 된다(saveReply).
        // 서버(server.js)도 같은 표시를 하지만, MCP 서버는 세션을 다시 켤 때까지 옛 코드로 돌 수 있어 훅에서도 한다.
        // 계획(plan)과 결정 정보(context, details)도 여기서 적는다. 옛 서버는 이 칸을 몰라 버린다.
        const args = input.tool_input ?? {}
        if (input.tool_name.endsWith('__update_card') && args.id !== undefined) {
          const id = String(args.id).replace(/^#?(?=\d)/, 'c')
          const card = readCards(dir, session).find((c) => c.id === id)
          // 결정 카드는 사용자가 카드만 보고 고를 수 있어야 한다. 옛 서버에는 context 칸이 없어 결과(result)에 적은
          // 설명까지 버려져, 질문과 선택지만 남은 카드가 올라갔다. 설명이 없으면 막고, result에 적었으면 context로 옮긴다.
          const decision = String(args.context ?? args.result ?? '').trim()
          if (card && args.status === 'needs_decision' && decision.length < 80) {
            return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'needs_decision needs the information the user decides from: call update_card again with context (or, if your update_card has no context field, result) in markdown: what you were doing and why you stopped, what you found, what each option changes and costs, and which you recommend and why' } }
          }
          if (card && args.status === 'working' && !card.plan && !String(args.plan ?? '').trim()) {
            return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'plan is required when a card is working: call update_card again with plan, a few short lines on what you will do' } }
          }
          changeCards(dir, session, (cards) => {
            const c = cards.find((x) => x.id === id)
            if (!c) return
            if (String(args.plan ?? '').trim()) c.plan = String(args.plan)
            if (args.status === 'needs_decision') {
              if (decision) c.context = decision
              if (Array.isArray(args.details)) c.details = args.details.map(String)
            }
            if (args.status === 'done') c.replying = true
            c.touched = true // 이번 턴에 다룬 카드(최종 응답을 한 카드에만 옮길지 정할 때 쓴다)
          })
        }
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Miller Code board' } }
      }
      if (input.tool_name !== 'AskUserQuestion') return null
      const questions = input.tool_input?.questions ?? []
      const question = questions.map((q) => q.question).join('\n')
      changeCards(dir, session, (cards) => {
        const last = (status) => cards.findLast((c) => c.status === status)
        const card = last('working') ?? last('needs_decision') ?? last('waiting') ?? addCard(cards, { title: titleFrom(question), body: '' })
        toTop(cards, card)
        card.status = 'needs_decision'
        card.question = question
        card.questions = questions.map((q) => ({ question: q.question, options: (q.options ?? []).map((o) => o.label), ...((q.options ?? []).some((o) => o.description) ? { details: (q.options ?? []).map((o) => o.description ?? '') } : {}), multi: q.multiSelect === true }))
        card.options = questions.flatMap((q) => (q.options ?? []).map((o) => o.label))
        delete card.answer
      })
      return null
    }
    case 'PermissionRequest': {
      // Claude가 도구를 쓰려고 승인을 기다린다. 터미널의 승인창은 그대로 두고, 카드를 결정 필요로 올려
      // 휴대폰·보드에서도 답할 수 있게 한다(답은 core가 승인창에 번호를 눌러 넣는다).
      const ask = permissionAsk(input)
      changeCards(dir, session, (cards) => {
        const last = (status) => cards.findLast((c) => c.status === status)
        const card = last('working') ?? last('needs_decision') ?? last('waiting') ?? addCard(cards, { title: titleFrom(ask.question), body: '' })
        toTop(cards, card)
        Object.assign(card, { status: 'needs_decision', ...ask })
        delete card.questions
        delete card.answer
      })
      return null
    }
    case 'PostToolUse': {
      // 도구가 돌았으면 그 도구의 승인은 끝났다(터미널에서 직접 허용했어도). 승인을 기다리던 바로 그 호출
      // (같은 도구, 같은 인자)일 때만 푼다. 승인을 기다리는 동안 다른 도구(Read 등)가 끝나도 그대로 둔다.
      if (input.tool_name !== 'AskUserQuestion') {
        sawOwnEpicEdit(session, input)
        answerCard(session, '허용', (pending) => pending.find((c) => sameCall(c.permission, input)))
        return null
      }
      const answers = input.tool_response?.answers ?? input.tool_input?.answers ?? {}
      const question = (input.tool_input?.questions ?? []).map((q) => q.question).join('\n')
      answerCard(session, Object.values(answers).flat().join(', '), (pending) => pending.findLast((c) => c.question === question) ?? pending.at(-1))
      return null
    }
    case 'Stop': {
      // stop_hook_active: 이미 한 번 돌려보낸 뒤다. 계속 막으면 끝나지 않으니 한 번만 묻는다.
      // 승인을 기다리던 카드가 남은 채 턴이 끝났으면 거부된 것이다.
      while (answerCard(session, '거부', (pending) => pending.find((c) => c.permission)));
      const left = input.stop_hook_active || input.background_tasks?.length ? [] : open().filter((c) => c.status === 'working' || (c.status === 'waiting' && !c.parked))
      // 여러 카드를 다룬 턴에서는 최종 응답을 카드 결과로 옮기지 않는다(다른 카드 이야기가 섞인다). 대신 끝낸 카드의
      // 결과가 한두 줄로 짧으면 한 번 돌려보내 그 카드 결과를 온전히 다시 적게 한다.
      const short = input.stop_hook_active || input.background_tasks?.length ? [] : shortResults(session, input.last_assistant_message ?? '')
      // 사용자에게 묻고 끝낸 카드(“푸시할까요?”)가 완료로 가면 완료 칸에 묻혀 질문이 안 보인다. 한 번 돌려보낸다.
      const asking = input.stop_hook_active || input.background_tasks?.length ? [] : askingCards(session, input.last_assistant_message ?? '')
      saveReply(session, input.last_assistant_message ?? '', [...left, ...short, ...asking].map((c) => c.id))
      if (!left.length && !short.length && !asking.length) return null
      const reasons = []
      if (asking.length) reasons.push(`Your reply ends with a question for the user, but these cards were set to "done":\n${asking.map(line).join('\n')}\nA card whose work ends with a question (such as "푸시할까요?" or "이렇게 바꿀까요?") is waiting on the user: call update_card on it with status "needs_decision", the question, options with your recommendation marked, and what you did in context. If the question was not for the user (rhetorical, or already answered), leave it done.`)
      if (left.length) reasons.push(`These Miller Code cards are still open:\n${left.map(line).join('\n')}\nUpdate each with update_card: "done" with a result if finished, "needs_decision" with a question if you are waiting for the user (also when you ended with choices for the user to pick), or continue the work if it is unfinished.`)
      if (short.length) reasons.push(`You handled several cards this turn, so your final reply is not copied into any card, and these finished cards have only a short result:\n${short.map(line).join('\n')}\nCall update_card on each with status "done" and the full result for that card alone (what you did or found, how you checked it, anything left for the user), not a one-line summary and without the other cards.`)
      return { decision: 'block', reason: `${reasons.join('\n\n')}\nDo not repeat your previous reply.` }
    }
  }
  return null
}

// 도구 호출을 가리키는 짧은 열쇠: 도구 이름과 인자. 승인 카드가 어느 호출을 기다리는지 안다.
function callKey(input) {
  return require('crypto').createHash('sha1').update(`${input.tool_name}\n${JSON.stringify(input.tool_input ?? {})}`).digest('hex').slice(0, 16)
}
function sameCall(permission, input) {
  if (!permission || permission.tool !== input.tool_name) return false
  if (permission.id && input.tool_use_id) return permission.id === input.tool_use_id
  return !permission.call || permission.call === callKey(input) // 예전 카드(열쇠 없음)는 도구 이름만 본다
}

// 승인창을 결정 카드로 옮긴다. 무슨 도구로 무엇을 하려는지를 정보로 보인다.
const TOOL_NAMES = { Bash: '명령 실행', Edit: '파일 수정', MultiEdit: '파일 수정', Write: '파일 쓰기', NotebookEdit: '노트북 수정', WebFetch: '웹 페이지 읽기', WebSearch: '웹 검색' }
function permissionAsk(input) {
  const tool = String(input.tool_name ?? '도구')
  const args = input.tool_input ?? {}
  const name = TOOL_NAMES[tool] ?? (tool.startsWith('mcp__') ? `${tool.split('__').slice(1).join(' › ')} 도구` : tool)
  const fence = (text) => `\`\`\`\n${clip(String(text), 1500).replace(/```/g, 'ˋˋˋ')}\n\`\`\``
  const detail = tool === 'Bash' ? [args.description && `**설명:** ${args.description}`, fence(args.command ?? '')]
    : args.file_path ? [`**파일:** \`${args.file_path}\``, args.old_string !== undefined && `**바꿀 부분**\n${fence(args.old_string)}\n**새 내용**\n${fence(args.new_string ?? '')}`, args.content !== undefined && fence(args.content)]
    : args.url ? [`**주소:** ${args.url}`, args.prompt && `**물을 것:** ${args.prompt}`]
    : [fence(JSON.stringify(args, null, 2))]
  const again = !!input.permission_suggestions?.length // 승인창에 '다시 묻지 않기'가 있을 때만
  const options = ['허용', ...(again ? ['허용하고 다시 묻지 않기'] : []), '거부']
  return {
    permission: { tool, call: callKey(input), ...(input.tool_use_id ? { id: input.tool_use_id } : {}) },
    question: `Claude가 ${name}을(를) 하려고 합니다. 허용할까요?`,
    context: [`Claude가 작업 중에 **${tool}** 도구를 쓰려고 승인을 기다리고 있습니다. 답하기 전까지 작업이 멈춰 있습니다.`, ...detail.filter(Boolean)].join('\n\n'),
    options,
    details: [
      '이번 한 번만 허용하고 작업을 이어 갑니다.',
      ...(again ? ['허용하고, 이 세션에서 같은 종류의 요청은 다시 묻지 않습니다(터미널 승인창의 2번).'] : []),
      '하지 않게 막습니다. 직접 입력칸에 쓰면 거부하고 그 내용을 Claude에게 대신 하라고 보냅니다.',
    ],
  }
}

// 대화 기록의 마지막 메시지가 사용자의 중단(Esc)이면 앞 턴은 응답 없이 끝났다. 턴이 도는 중이면 마지막은 도구 호출이나 결과다.
function interrupted(transcript) {
  if (!transcript) return true // 모르면 예전처럼 비운다
  try {
    const fd = fs.openSync(transcript, 'r')
    const size = fs.fstatSync(fd).size
    const length = Math.min(size, 256 * 1024)
    const buffer = Buffer.alloc(length)
    fs.readSync(fd, buffer, 0, length, size - length)
    fs.closeSync(fd)
    const rows = buffer.toString('utf8').split('\n').slice(1).filter(Boolean)
    for (let i = rows.length - 1; i >= 0; i--) {
      let entry
      try { entry = JSON.parse(rows[i]) } catch { continue }
      if (entry.type !== 'user' && entry.type !== 'assistant') continue
      return entry.type === 'user' && /\[Request interrupted by user/.test(JSON.stringify(entry.message?.content ?? ''))
    }
    return false
  } catch {
    return true
  }
}

// 이번 턴에 끝낸 카드(replying)의 결과를 최종 응답 전문으로 바꾼다.
// left는 상태를 안 바꿔 돌려보내는 카드다. 다음 응답은 짧은 마무리일 수 있으니 지금 응답을 적어 두고 둘 중 긴 쪽을 쓴다.
// 여러 카드를 다룬 최종 응답에서 그 카드(#133)의 단락만 잘라 낸다. 단락은 '#번호'로 시작하는 줄
// (**#133 검색창:** …, ## #133 …, - **#133** …)에서 시작해 다른 카드 번호로 시작하는 줄이나 응답 끝까지다.
// 머리의 번호와 제목은 카드에 이미 있으니 떼고, 그 줄에 이어진 본문은 남긴다. 못 찾으면 null.
const HEAD = /^\s*(?:#{1,4}\s+|[-*]\s+)?(?:\*\*)?#(\d+)(?=[\s*:.)])/ // '#133은 …' 같은 문장 첫머리는 단락 머리가 아니다
function sectionFor(reply, id) {
  const lines = reply.split('\n')
  const number = id.replace(/^c/, '')
  const start = lines.findIndex((l) => HEAD.exec(l)?.[1] === number)
  if (start < 0) return null
  let end = lines.findIndex((l, i) => i > start && HEAD.test(l) && HEAD.exec(l)[1] !== number)
  if (end < 0) end = lines.length
  // 머리 줄: '**#133 제목:** 본문' → '본문', '## #133 제목' → ''
  const head = lines[start].replace(/^\s*(?:#{1,4}\s+|[-*]\s+)?/, '')
  const rest = /^\*\*#\d+[^*]*\*\*\s*:?\s*(.*)$/.exec(head)?.[1] ?? (/^#\d+[^:]*:\s*(.+)$/.exec(head)?.[1] ?? '')
  // 머리 아래 줄들의 들여쓰기(목록 안의 하위 항목이면 한 단계)를 빼고, 앞뒤 빈 줄을 지운다
  const after = lines.slice(start + 1, end)
  const indent = Math.min(Infinity, ...after.filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length))
  const text = [rest, ...after.map((l) => l.slice(Math.min(indent, /^ */.exec(l)[0].length)))].join('\n').trim()
  return text.length >= 40 ? text : null
}

// 여러 카드를 다룬 턴에서 결과가 짧게 남고, 최종 응답에서도 그 카드 단락을 찾지 못한 끝낸 카드
const SHORT_RESULT = 300
function shortResults(session, reply) {
  const cards = readCards(dir, session)
  if (cards.filter((c) => c.replying || c.touched).length < 2) return []
  return cards.filter((c) => c.replying && c.status === 'done' && (c.result ?? '').trim().length < SHORT_RESULT && !sectionFor(reply, c.id))
}

// 글이 사용자에게 묻는 말로 끝나는가: 마지막 줄 끝의 ?(꾸밈 기호는 뺀다), 또는 '~까요.'
function endsWithQuestion(text) {
  const last = (text ?? '').trim().split('\n').filter((l) => l.trim()).at(-1) ?? ''
  const tail = last.replace(/[\s*_`)\]"'”’」』]+$/u, '')
  return /[?？]$/.test(tail) || /(까요|할래요|될까요)[.!]?$/.test(tail)
}
// 이번 턴에 완료로 간 카드 중 사용자에게 묻고 끝난 카드. 카드 하나만 다뤘으면 최종 응답이 그 카드 결과가 되니 응답을 본다.
// 이번 턴에 결정 필요로 올린 카드가 있으면 그 질문이 이미 보드에 있으니 묻지 않는다.
function askingCards(session, reply) {
  const cards = readCards(dir, session)
  const handled = cards.filter((c) => c.replying || c.touched)
  if (handled.some((c) => c.status === 'needs_decision')) return []
  const finished = cards.filter((c) => c.replying && c.status === 'done')
  if (finished.length === 1 && handled.length === 1) return endsWithQuestion(reply) || endsWithQuestion(finished[0].result) ? finished : []
  const own = finished.filter((c) => endsWithQuestion(c.result))
  return own.length ? own : endsWithQuestion(reply) ? finished : []
}

function saveReply(session, message, left = []) {
  const reply = message.trim()
  if (!left.length && !readCards(dir, session).some((c) => c.replying || c.reply || c.touched)) return
  changeCards(dir, session, (cards) => {
    // 이번 턴에 다룬 카드가 끝낸 카드 하나뿐일 때만 최종 응답을 그 카드 결과로 옮긴다. 다른 카드를 결정 필요로
    // 돌리거나 함께 다뤘으면 최종 응답에 그 카드 이야기도 섞여 있다(#133에 #132 내용이 들어갔던 것처럼).
    const single = cards.filter((c) => c.replying).length === 1 && cards.filter((c) => c.replying || c.touched).length === 1
    for (const card of cards) {
      const best = reply.length > (card.reply?.length ?? 0) ? reply : card.reply
      // 돌려보내는 중이면 이번 턴이 이어진다: 표시를 그대로 두고 응답만 모아 둔다
      if (left.length) {
        if (best && (card.replying || left.includes(card.id))) card.reply = best
        continue
      }
      // 한 턴에 카드를 여럿 끝냈으면 최종 응답은 그 카드들을 한데 정리한 것이라 카드마다 넣지 않는다. 각자 적은 결과를 둔다.
      if (card.replying && reply && best && single && best.length > (card.result?.length ?? 0)) card.result = best
      // 여러 카드를 다룬 턴: 최종 응답에서 이 카드 단락만 잘라 넣는다(Claude가 적은 결과보다 길 때)
      else if (card.replying && card.status === 'done' && best && !single) {
        const part = sectionFor(best, card.id)
        if (part && part.length > (card.result?.length ?? 0)) card.result = part
      }
      delete card.replying
      delete card.reply
      delete card.touched
    }
  })
}

const EPIC_LIMIT = 8000

// 에픽 안내 문서는 세션을 시작할 때(압축 뒤 포함)와, 배정이나 문서가 바뀐 뒤 첫 메시지에만 넣는다.
function epicNote(session, always) {
  if (!epics) return ''
  // 에픽에서 연 탭이면 새 세션(/clear 포함)도 그 에픽에 넣는다.
  if (always && tabEpic) changeEpics(epics, (data) => { if (!(session in data.sessions) && data.epics.some((e) => e.id === tabEpic)) data.sessions[session] = tabEpic })
  const { epic, doc, stamp, seenFile } = epicState(session)
  let seen = ''
  try { seen = fs.readFileSync(seenFile, 'utf8') } catch {}
  if (seen === stamp && !(always && epic)) return ''
  fs.writeFileSync(seenFile, stamp)
  if (!epic) return always ? '' : 'Miller Code epic: this session is no longer assigned to an epic. Ignore the earlier epic guide.'
  const file = docPath(epics, epic)
  const body = doc.length > EPIC_LIMIT ? `The guide is long; read it from ${file} before working.` : `Guide (${file}):\n\n${doc}`
  return `# Miller Code epic: ${epic.title}\nThe user assigned this session to the epic "${epic.title}". Other sessions work on the same epic, and every new session starts from its guide, so the guide is the knowledge the sessions share. Follow it.${seen && !always ? ' The guide or assignment changed since you last saw it.' : ''}\n\n${EPIC_RULES.replace('<file>', file)}\n\n${body}`
}

// 에픽 안내 문서는 세션들이 함께 키우는 지식 문서다. Claude가 일하면서 직접 고쳐 쓴다.
const EPIC_RULES = `Keep the guide (<file>) current yourself, as you work, without being asked:
- What goes in: anything a session that does not know it would get wrong, look up again, or ask the user again. That covers the goal and what was decided not to do, the current structure, constraints and pitfalls the code does not show, and approaches that were tried and did not work.
- What stays out: work logs, progress, and decision lists. Most decisions only matter to their card; fold the rules that will keep applying into the body, each with its reason.
- Rewrite instead of appending, keep it short, and delete what has become wrong.
- Change the goal and scope only when the user says so.
- Edit it when you learn something that passes the test above, before you finish that card, not at the end of the session. Leave it alone when nothing does.`

// 이 세션의 에픽과 그 문서, 마지막으로 Claude에게 보인 내용을 적어 두는 파일
function epicState(session) {
  const data = readEpics(epics)
  const epic = data.epics.find((e) => e.id === data.sessions[session])
  const doc = epic ? readDoc(epics, epic) : ''
  return { epic, doc, stamp: epic ? `${epic.id}\n${epic.title}\n${doc}` : '', seenFile: path.join(dir, `${session}.epic`) }
}

// Claude가 이 세션의 에픽 문서를 직접 고쳤으면, 다음 메시지에 고친 문서를 되돌려 넣지 않도록 본 것으로 적는다.
function sawOwnEpicEdit(session, input) {
  if (!epics || !input.tool_input?.file_path) return
  const { epic, stamp, seenFile } = epicState(session)
  if (epic && path.resolve(input.tool_input.file_path) === path.resolve(docPath(epics, epic))) fs.writeFileSync(seenFile, stamp)
}

const titleFrom = (text) => {
  const first = text.trim().split('\n')[0]
  return first.length > 60 ? `${first.slice(0, 60)}…` : first || '(내용 없음)'
}

// 결정을 기다리던 카드에 답을 적고 다시 작업 중으로 옮긴다. pick은 기다리는 카드와 전체 카드를 받아 하나를 고른다.
function answerCard(session, answer, pick) {
  const choose = (cards) => pick(cards.filter((c) => c.status === 'needs_decision'), cards)
  if (!choose(readCards(dir, session))) return null
  return changeCards(dir, session, (cards) => {
    const card = choose(cards)
    toTop(cards, card)
    card.status = 'working'
    card.answer = answer
    delete card.permission
    return card
  })
}

// 어느 카드의 답인지 분명할 때만 연결한다: 번호를 썼거나, 기다리는 카드가 하나거나, 선택지가 한 카드에만 있을 때.
function answerFrom(session, text) {
  const [, number, decided, rest] = text.match(/^#(\d+)\s*(결정\s*:)?\s*([\s\S]*)$/) ?? []
  if (number) return answerCard(session, rest, (pending, cards) => (decided ? cards : pending).find((c) => c.id === `c${number}`))
  return answerCard(session, text, (pending) => {
    const matching = pending.length > 1 ? pending.filter((c) => c.options?.includes(text)) : pending
    return matching.length === 1 ? matching[0] : null
  })
}

// 상세 창에서 작업을 취소하면(#3 작업 취소) 카드를 지운다. 화면이 먼저 지웠어도 된다.
function cancelFrom(session, text) {
  const [, number] = text.match(/^#(\d+)\s*작업\s*취소\s*$/) ?? []
  if (!number) return null
  const id = `c${number}`
  changeCards(dir, session, (cards) => {
    const at = cards.findIndex((c) => c.id === id && c.status !== 'done')
    if (at >= 0) cards.splice(at, 1)
    for (const c of cards) if (c.followUps) c.followUps = c.followUps.filter((f) => f !== id)
  })
  return id
}

// 대기·작업 중 카드에 보낸 보충(#3 보충: ...)은 새 카드를 만들지 않고 그 카드에 덧붙인다. 그사이 끝났으면 추가 작업으로 본다.
function moreFrom(session, text) {
  const [, number, rest] = text.match(/^#(\d+)\s*보충\s*:\s*([\s\S]+)$/) ?? []
  if (!number || !readCards(dir, session).some((c) => c.id === `c${number}` && c.status !== 'done')) return null
  return changeCards(dir, session, (cards) => {
    const card = cards.find((c) => c.id === `c${number}`)
    card.additions = [...(card.additions ?? []), rest.trim()]
    return card
  })
}

// 완료 카드에서 보낸 추가 작업(#3 추가 작업: ...)은 새 카드로 만들고 원래 카드와 서로 잇는다.
function followUpFrom(session, text) {
  const [, number, rest] = text.match(/^#(\d+)\s*(?:추가\s*작업|보충)\s*:\s*([\s\S]+)$/) ?? []
  if (!number || !readCards(dir, session).some((c) => c.id === `c${number}`)) return null
  const queued = readCards(dir, session).some((c) => c.status === 'working')
  return changeCards(dir, session, (cards) => {
    const parent = cards.find((c) => c.id === `c${number}`)
    const card = addCard(cards, { status: 'waiting', title: titleFrom(rest), body: rest.trim(), parent: parent.id }) // 작업 중은 Claude가 계획과 함께 옮긴다
    parent.followUps = [...(parent.followUps ?? []), card.id]
    return { card, parent, queued }
  })
}

const clip = (text, n) => (text.length > n ? `${text.slice(0, n)}…` : text)

// 카드를 만들지 Claude가 판단하게 두면 빠뜨린다. 메시지가 오는 순간 여기서 만든다.
// Claude Code는 여러 줄을 붙여 넣은 메시지를 <pasted_content id="…">…</pasted_content id="…">로 감싸 넘긴다.
// Miller Code가 보내는 추가 작업·답·보충·취소도 붙여넣기로 가니, 메시지 전체가 붙여넣기 하나면 벗겨서 읽는다.
function unwrapPaste(text) {
  const [, id, inner] = text.trim().match(/^<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content id="\1">$/) ?? []
  return id === undefined ? text : inner
}

function cardFor(session, raw) {
  if (/^\s*<task-notification>/.test(raw)) return '' // 백그라운드 작업 알림은 사용자가 보낸 말이 아니다
  const prompt = unwrapPaste(raw)
  const cancelled = cancelFrom(session, prompt.trim())
  if (cancelled) return `Miller Code board: the user cancelled card ${cancelled} and removed it from the board. No card was made for this message. Stop any work on ${cancelled}: do not continue, redo or undo it unless asked, and do not call update_card on it. Reply in one short line.`
  const more = moreFrom(session, prompt.trim())
  if (more) return `Miller Code board: this message adds to the request of card ${more.id} "${more.title}" (${more.status}). No new card was made: it was appended to ${more.id}. Take it into account for ${more.id} and keep that card accurate. Before your final reply, call update_card on ${more.id}: "done" with the full result (not a one-line summary), or "needs_decision" with a question and the context the user needs to decide, if you need something from the user, which includes ending with choices for the user to pick (drafts, mockups, alternatives) with your recommendation marked.\n${more.id} request: ${clip(more.body ?? more.title, 1500)}`
  const follow = followUpFrom(session, prompt.trim())
  if (follow) {
    const { card, parent, queued } = follow
    const state = queued ? '"waiting" in the queue behind cards still being worked on' : '"waiting"'
    return `Miller Code board: this message is a follow-up to finished card ${parent.id} "${parent.title}". It is new card ${card.id}, ${state}, linked to ${parent.id}. Leave ${parent.id} as it is. Do not create another card for it. When you start on it, call update_card on ${card.id} with status "working" and a plan (a few short lines on what you will do). Before your final reply, call update_card on ${card.id}: "done" with the full result (not a one-line summary), or "needs_decision" with a question and the context the user needs to decide, if you need something from the user, which includes ending with choices for the user to pick (drafts, mockups, alternatives) with your recommendation marked.\n${parent.id} request: ${clip(parent.body ?? parent.title, 1500)}${parent.result ? `\n${parent.id} result: ${clip(parent.result, 3000)}` : ''}`
  }
  const answered = answerFrom(session, prompt.trim())
  if (answered) return `Miller Code board: this message was taken as the answer to card ${answered.id} "${answered.title}"${answered.question ? ` (question: ${answered.question})` : ''}, which is "working" again. If it is not an answer, set ${answered.id} back to "needs_decision" and call create_card for this message. Before your final reply, set the card to "done" or "needs_decision".`
  const pending = readCards(dir, session).filter((c) => c.status === 'needs_decision')
  // ponytail: 작업 중 카드가 남아 있으면 턴이 도는 중으로 본다. Esc로 끊긴 턴의 카드가 남아 있으면 새 메시지도 대기로 들어가니, 그때는 Claude가 시작하며 옮긴다.
  const queued = readCards(dir, session).some((c) => c.status === 'working')
  // 작업 중은 계획이 있어야 한다. 새 카드는 대기로 두고 Claude가 시작하며 계획과 함께 옮긴다.
  const card = changeCards(dir, session, (cards) => addCard(cards, { status: 'waiting', title: titleFrom(prompt), body: prompt.trim() }))
  const state = queued ? '"waiting" in the queue behind cards still being worked on' : '"waiting"'
  return `Miller Code board: this message is card ${card.id}, ${state}. Do not create another card for it. When you start on it, call update_card on it with status "working" and a plan (a few short lines on what you will do); it cannot be working without one. Before your final reply, call update_card on it: "done" with the full result (not a one-line summary), or "needs_decision" with a question and the context the user needs to decide, if you need something from the user, which includes ending with choices for the user to pick (drafts, mockups, alternatives) with your recommendation marked.${pending.length > 1 ? ` Several cards are waiting for a decision (${pending.map((c) => c.id).join(', ')}). If this message answers one of them, set that card to "working" with the answer and ${card.id} to "done"; if you cannot tell which one, ask.` : ''}`
}

// Miller Code 밖에서 불렸으면 아무 일도 하지 않는다.
if (dir && terminal) {
  const output = handle(JSON.parse(fs.readFileSync(0, 'utf8')))
  if (output) process.stdout.write(JSON.stringify(output))
}
