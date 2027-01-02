const test = require('node:test')
const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { readCards, changeCards } = require('../plugin/board')

test('카드가 대기 → 작업 중 → 결정 필요 → 작업 중 → 완료로 움직인다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const run = (script, input) => {
    const out = spawnSync(process.execPath, [path.join(__dirname, '../plugin', script)], { input, encoding: 'utf8', env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: 't1' } })
    assert.equal(out.status, 0, out.stderr)
    return out.stdout
  }
  const hook = (name, extra) => {
    const out = run('hook.js', JSON.stringify({ session_id: 's1', hook_event_name: name, ...extra }))
    return out ? JSON.parse(out) : null
  }
  const tool = (name, args) => JSON.parse(run('server.js', `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}\n`)).result
  const status = () => readCards(dir, 's1').map((c) => c.status)

  const say = (prompt) => hook('UserPromptSubmit', { prompt }).hookSpecificOutput.additionalContext
  const ask = (question) => hook('PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question, options: [{ label: 'A' }, { label: 'B' }] }] } })
  const answer = (value) => hook('PostToolUse', { tool_name: 'AskUserQuestion', tool_response: { answers: { q: value } } })

  assert.match(hook('SessionStart').hookSpecificOutput.additionalContext, /update_card/)
  assert.equal(hook('Stop'), null)

  // 단순한 질문도 보내는 순간 카드가 된다
  // 새 카드는 대기로 생기고, Claude가 계획과 함께 작업 중으로 옮긴다
  assert.match(say('1+x가 뭔지 대답해\nx는 물어봐'), /card c1, "waiting"/)
  assert.deepStrictEqual(readCards(dir, 's1'), [{ id: 'c1', status: 'waiting', title: '1+x가 뭔지 대답해', body: '1+x가 뭔지 대답해\nx는 물어봐' }])
  // 훅이 계획을 적고, 계획 없이 작업 중으로 옮기려 하면 막는다(옛 MCP 서버가 plan을 몰라도)
  const pre = (args) => hook('PreToolUse', { tool_name: 'mcp__plugin_miller-code_board__update_card', tool_input: args }).hookSpecificOutput
  assert.equal(pre({ id: 'c1', status: 'working' }).permissionDecision, 'deny')
  assert.equal(pre({ id: '#1', status: 'working', plan: '물어본다' }).permissionDecision, 'allow')
  assert.equal(readCards(dir, 's1')[0].plan, '물어본다')
  // 결정 카드는 고를 정보 없이 올리지 못하고, 옛 서버라 context 칸이 없어 result에 적었으면 context로 옮긴다
  assert.equal(pre({ id: 'c1', status: 'needs_decision', question: 'x가 뭐예요?', options: ['1', '2'] }).permissionDecision, 'deny')
  const why = 'x를 물어보려고 멈췄습니다. 1이면 답은 2이고 2이면 답은 3입니다. 문제에 x가 없어서 제가 정할 수 없습니다. 추천은 없습니다. '.repeat(2)
  assert.equal(pre({ id: 'c1', status: 'needs_decision', question: 'x가 뭐예요?', options: ['1', '2'], result: why }).permissionDecision, 'allow')
  assert.equal(readCards(dir, 's1')[0].context, why.trim())
  changeCards(dir, 's1', (cards) => { delete cards[0].context })
  tool('update_card', { id: 'c1', status: 'working', plan: '물어본다' })
  assert.equal(hook('PreToolUse', { tool_name: 'Edit' }), null)
  assert.equal(hook('Stop').decision, 'block')
  assert.equal(hook('Stop', { stop_hook_active: true }), null)
  assert.equal(hook('Stop', { background_tasks: [{}] }), null)

  // 선택창으로 물으면 결정 필요, 답하면 작업 중
  ask('x는?')
  assert.deepStrictEqual(status(), ['needs_decision'])
  assert.deepStrictEqual(readCards(dir, 's1')[0].questions, [{ question: 'x는?', options: ['A', 'B'], multi: false }])
  assert.equal(hook('Stop'), null)
  answer('B')
  assert.equal(readCards(dir, 's1')[0].answer, 'B')
  assert.deepStrictEqual(status(), ['working'])

  // 도구 승인창도 결정 필요가 된다. 도구가 돌면 허용, 승인을 기다린 채 턴이 끝나면 거부로 본다
  hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm -rf build', description: '빌드 지우기' }, permission_suggestions: [{}] })
  let pc = readCards(dir, 's1')[0]
  assert.deepStrictEqual([pc.status, pc.permission.tool, pc.options], ['needs_decision', 'Bash', ['허용', '허용하고 다시 묻지 않기', '거부']])
  assert.match(pc.context, /rm -rf build/)
  // 승인을 기다리는 동안 무관한 도구(Read, 다른 Bash)가 끝나도 풀리지 않는다
  hook('PostToolUse', { tool_name: 'Read', tool_input: { file_path: '/x' } })
  hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } })
  assert.equal(readCards(dir, 's1')[0].status, 'needs_decision')
  hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'rm -rf build', description: '빌드 지우기' } })
  pc = readCards(dir, 's1')[0]
  assert.deepStrictEqual([pc.status, pc.answer, pc.permission], ['working', '허용', undefined])
  hook('PermissionRequest', { tool_name: 'Write', tool_input: { file_path: '/a.txt', content: 'x' } })
  assert.deepStrictEqual(readCards(dir, 's1')[0].options, ['허용', '거부'])
  hook('Stop', { stop_hook_active: true })
  pc = readCards(dir, 's1')[0]
  assert.deepStrictEqual([pc.status, pc.answer], ['working', '거부'])

  // 글로 물었을 때는 다음 메시지가 답이다. 새 카드를 만들지 않는다
  tool('update_card', { id: 'c1', status: 'needs_decision', question: '정말?', context: '배경' })
  assert.match(say('응'), /answer to card c1/)
  assert.equal(readCards(dir, 's1')[0].answer, '응')
  assert.deepStrictEqual(status(), ['working'])
  say('<task-notification>끝</task-notification>')
  assert.deepStrictEqual(status(), ['working'])

  assert.equal(tool('update_card', { id: 'c1', status: 'done' }).isError, true)
  assert.equal(tool('update_card', { id: 'c1', status: 'needs_decision' }).isError, true)
  assert.equal(tool('update_card', { id: 'c9', status: 'done', result: 'x' }).isError, true)
  assert.deepStrictEqual(status(), ['working'])
  tool('update_card', { id: 'c1', title: '1+x 계산', status: 'done', result: '3' })
  assert.equal(readCards(dir, 's1')[0].title, '1+x 계산')
  changeCards(dir, 's1', (cards) => { cards[0].read = true })
  tool('update_card', { id: 'c1', status: 'done', result: '4' }) // 끝난 카드의 결과만 다시 적으면 읽음은 그대로
  assert.equal(readCards(dir, 's1')[0].read, true)
  tool('update_card', { id: 'c1', status: 'working', plan: '다시 본다' })
  tool('update_card', { id: 'c1', status: 'done', result: '5' }) // 다시 일했다가 끝내면 읽지 않은 것이 된다
  assert.equal(readCards(dir, 's1')[0].read, undefined)
  assert.equal(hook('Stop'), null)

  assert.match(tool('create_card', { title: '다른 일', description: '별도' }).content[0].text, /c2/)
  assert.deepStrictEqual(status(), ['done', 'waiting'])
  tool('update_card', { id: 'c2', status: 'done', result: '끝' })
  for (const [title, options] of [['첫째', ['가', '나']], ['둘째', ['다', '라']]]) {
    const id = tool('create_card', { title, description: '-' }).content[0].text.match(/c\d+/)[0]
    tool('update_card', { id, status: 'needs_decision', question: title, context: '배경', options })
  }
  assert.match(say('나'), /answer to card c3/) // 여럿이 기다리면 선택지가 맞는 카드의 답으로 본다
  // 번호를 쓰면 그 카드의 답이다. 번호도 맞는 선택지도 없으면 추측하지 않는다
  const waiting = () => { for (const id of ['c3', 'c4']) tool('update_card', { id, status: 'needs_decision', question: '할까?', context: '배경', options: ['예', '아니오'] }) }
  const card = (id) => readCards(dir, 's1').find((c) => c.id === id)
  waiting()
  assert.match(say('#3 결정: 직접\n쓴 답'), /answer to card c3 "첫째" \(question: 할까\?\)/)
  assert.deepStrictEqual([card('c3').answer, card('c3').status, card('c4').status], ['직접\n쓴 답', 'working', 'needs_decision'])
  waiting()
  assert.match(say('#4 예'), /answer to card c4/)
  waiting()
  assert.match(say('예'), /this message is card c5.*Several cards are waiting for a decision \(c3, c4\)/)
  assert.deepStrictEqual([card('c3').status, card('c4').status], ['needs_decision', 'needs_decision'])
  assert.match(say('#1 이어서 해 줘'), /this message is card c6/) // 결정을 기다리지 않는 카드 이야기는 새 요청이다
  assert.equal(tool('update_card', { id: '#5', status: 'done', result: '끝' }).isError, undefined)
  tool('update_card', { id: 'c6', status: 'done', result: '끝' })
  for (const id of ['c3', 'c4']) tool('update_card', { id, status: 'done', result: '끝' })
  ask('카드 없이 물으면?') // 옮길 카드가 없어도 보드에 나온다
  assert.deepStrictEqual(status(), [...Array(6).fill('done'), 'needs_decision'])
  // 작업 중인 카드가 있을 때 온 메시지는 대기열에 들어간다
  answer('A')
  assert.match(say('하나 더'), /card c8, "waiting" in the queue/)
  assert.equal(card('c8').status, 'waiting')
})

test('최종 응답이 이번 턴에 끝낸 카드의 결과가 된다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const run = (script, input) => {
    const out = spawnSync(process.execPath, [path.join(__dirname, '../plugin', script)], { input: `${JSON.stringify(input)}\n`, encoding: 'utf8', env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: 't1', MILLER_CODE_EPICS: '' } })
    assert.equal(out.status, 0, out.stderr)
    return out.stdout
  }
  const hook = (name, extra) => run('hook.js', { session_id: 's1', hook_event_name: name, ...extra })
  const say = (prompt) => hook('UserPromptSubmit', { prompt })
  const done = (id) => run('server.js', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_card', arguments: { id, status: 'done', result: '요약' } } })
  const stop = (last_assistant_message, extra) => hook('Stop', { last_assistant_message, ...extra })
  const results = () => readCards(dir, 's1').map((c) => c.result)

  say('하나')
  done('c1')
  assert.equal(stop('## 자세한 응답'), '')
  assert.deepStrictEqual(results(), ['## 자세한 응답'])

  // 상태를 빠뜨려 돌려보내면 짧은 마무리 말이 아니라 먼저 쓴 응답이 남는다. 앞 턴의 결과는 그대로다
  say('둘')
  assert.match(stop('먼저 쓴 자세한 응답'), /block/)
  done('c2')
  stop('끝', { stop_hook_active: true })
  assert.deepStrictEqual(results(), ['## 자세한 응답', '먼저 쓴 자세한 응답'])

  // 응답 전에 중단되면 요약이 남고, 다음 턴의 응답이 적히지 않는다
  say('셋')
  done('c3')
  say('넷')
  done('c4')
  stop('넷의 응답', { background_tasks: [{}] })
  assert.deepStrictEqual(results().slice(2), ['요약', '넷의 응답'])
  assert.ok(readCards(dir, 's1').every((c) => !('replying' in c) && !('reply' in c)))

  // 옛 MCP 서버(표시를 안 함)로 도는 세션도 훅이 표시해 응답이 결과가 된다
  say('다섯')
  hook('PreToolUse', { tool_name: 'mcp__plugin_miller-code_board__update_card', tool_input: { id: '#5', status: 'done', result: '요약' } })
  changeCards(dir, 's1', (cards) => { const c = cards.find((x) => x.id === 'c5'); c.status = 'done'; c.result = '요약' })
  stop('다섯의 응답')
  assert.equal(results()[4], '다섯의 응답')

  // 한 턴에 카드 하나를 끝내고 다른 카드를 결정 필요로 돌렸으면, 두 카드 이야기가 섞인 최종 응답을 옮기지 않는다
  {
    const pre = (args) => hook('PreToolUse', { tool_name: 'mcp__plugin_miller-code_board__update_card', tool_input: args })
    const n = readCards(dir, 's1').length
    changeCards(dir, 's1', (cards) => { cards.push({ id: 'c90', status: 'working', title: '가', plan: 'p' }, { id: 'c91', status: 'working', title: '나', plan: 'p' }) })
    pre({ id: 'c91', status: 'needs_decision', question: '어느 쪽?', context: '맥락 '.repeat(30) })
    pre({ id: 'c90', status: 'done', result: '가 결과' })
    changeCards(dir, 's1', (cards) => { Object.assign(cards.find((c) => c.id === 'c90'), { status: 'done', result: '가 결과' }); Object.assign(cards.find((c) => c.id === 'c91'), { status: 'needs_decision', question: '어느 쪽?' }) })
    // 끝낸 카드 결과가 짧으면 한 번 돌려보내 그 카드 결과만 온전히 다시 적게 한다
    assert.match(stop('#90은 끝났고, #91은 정해 주셔야 합니다. 아주 긴 두 카드 이야기'), /c90[\s\S]*full result for that card alone/)
    const full = '가 결과를 온전히 적은 글 '.repeat(20)
    changeCards(dir, 's1', (cards) => { cards.find((c) => c.id === 'c90').result = full })
    assert.equal(stop('다시 적었습니다', { stop_hook_active: true }), '')
    assert.equal(readCards(dir, 's1').find((c) => c.id === 'c90').result, full)
    assert.ok(readCards(dir, 's1').every((c) => !('touched' in c)))

    // 최종 응답이 카드별 단락(**#90 …:**)으로 나뉘어 있으면 그 카드 단락만 잘라 결과로 넣고 돌려보내지 않는다
    changeCards(dir, 's1', (cards) => { Object.assign(cards.find((c) => c.id === 'c90'), { status: 'working', result: undefined }) })
    pre({ id: 'c91', status: 'needs_decision', question: '어느 쪽?', context: '맥락 '.repeat(30) })
    pre({ id: 'c90', status: 'done', result: '가 결과' })
    changeCards(dir, 's1', (cards) => { Object.assign(cards.find((c) => c.id === 'c90'), { status: 'done', result: '가 결과' }) })
    const mixed = '#90은 끝났고 #91은 정해 주세요.\n\n- **#90 가 고침:** 가를 고쳐서 푸시했습니다. 데모로 확인했고 오류는 없습니다.\n  - 남은 일은 없습니다.\n- **#91 나 결정:** 둘 중 하나를 골라 주세요.'
    assert.equal(stop(mixed), '')
    assert.equal(readCards(dir, 's1').find((c) => c.id === 'c90').result, '가를 고쳐서 푸시했습니다. 데모로 확인했고 오류는 없습니다.\n- 남은 일은 없습니다.')
    changeCards(dir, 's1', (cards) => { cards.splice(n) })
  }

  // 사용자에게 묻고 끝냈는데(“푸시할까요?”) 완료로 가면 한 번 돌려보내 결정 필요로 올리게 한다
  {
    const n = readCards(dir, 's1').length
    say('질문으로 끝나는 일')
    done(`c${n + 1}`)
    assert.match(stop('고쳐서 커밋했어요. **푸시할까요?**'), /ends with a question[\s\S]*needs_decision/)
    assert.equal(stop('고쳐서 커밋했어요. 푸시할까요?', { stop_hook_active: true }), '')
    // 묻지 않고 끝낸 응답, 이번 턴에 이미 결정 필요로 올린 카드가 있을 때는 돌려보내지 않는다
    say('그냥 끝나는 일')
    done(`c${n + 2}`)
    assert.equal(stop('고쳐서 커밋했어요. 왜 그런지는 위에 적었어요.'), '')
    changeCards(dir, 's1', (cards) => { cards.splice(n) })
  }

  // 턴이 도는 중에 보낸 메시지는 앞서 끝낸 카드의 표시를 지우지 않는다. Esc로 끊긴 뒤면 지운다
  const transcript = path.join(dir, 't.jsonl')
  const write = (...entries) => fs.writeFileSync(transcript, entries.map((e) => JSON.stringify(e)).join('\n') + '\n')
  say('여섯')
  done('c6')
  write({ type: 'user', message: { content: '여섯' } }, { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } })
  hook('UserPromptSubmit', { prompt: '일곱', transcript_path: transcript })
  done('c7')
  stop('여섯과 일곱의 응답')
  // 한 턴에 둘을 끝냈으면 최종 응답은 둘을 함께 정리한 것이라 넣지 않고, 각자 적은 결과를 둔다
  assert.deepStrictEqual(results().slice(5, 7), ['요약', '요약'])
  say('여덟')
  done('c8')
  write({ type: 'assistant', message: { content: [{ type: 'text', text: '하던 말' }] } }, { type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
  hook('UserPromptSubmit', { prompt: '아홉', transcript_path: transcript })
  done('c9')
  stop('아홉의 응답')
  assert.deepStrictEqual(results().slice(7, 9), ['요약', '아홉의 응답'])

  // 턴 중에 대화를 압축해도 끝낸 카드의 표시는 남는다
  say('열')
  done('c10')
  hook('SessionStart', { source: 'compact' })
  stop('열의 응답')
  assert.equal(results()[9], '열의 응답')
})

test('에픽 안내 문서는 배정이나 문서가 바뀔 때만 전한다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const epics = path.join(dir, 'epics')
  const { changeEpics, docPath } = require('../plugin/epics')
  const hook = (session, name, env = {}) => {
    const out = spawnSync(process.execPath, [path.join(__dirname, '../plugin/hook.js')], {
      input: JSON.stringify({ session_id: session, hook_event_name: name, prompt: 'hi' }), encoding: 'utf8',
      env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: 't1', MILLER_CODE_EPICS: epics, ...env },
    })
    assert.equal(out.status, 0, out.stderr)
    return JSON.parse(out.stdout).hookSpecificOutput.additionalContext
  }
  const epic = { id: 'e1', title: '결제' }
  changeEpics(epics, (data) => { data.epics.push(epic) })
  fs.writeFileSync(docPath(epics, epic), '# 결제\n토스 연동')

  // 에픽에서 연 탭의 새 세션은 그 에픽에 들어가고 시작할 때 문서를 받는다
  assert.match(hook('s1', 'SessionStart', { MILLER_CODE_EPIC: 'e1' }), /epic: 결제[\s\S]*토스 연동/)
  assert.doesNotMatch(hook('s1', 'UserPromptSubmit'), /epic/)
  fs.writeFileSync(docPath(epics, epic), '# 결제\n카카오 연동')
  assert.match(hook('s1', 'UserPromptSubmit'), /changed[\s\S]*카카오 연동/)
  assert.doesNotMatch(hook('s1', 'UserPromptSubmit'), /epic/)

  // 안내 문서는 Claude가 일하면서 직접 고쳐 쓰는 공유 지식 문서다. Claude가 고친 것은 그 세션에 되돌려 넣지 않는다
  assert.match(hook('s1', 'SessionStart'), /Keep the guide[\s\S]*Rewrite instead of appending/)
  fs.writeFileSync(docPath(epics, epic), '# 결제\n카카오 연동. 웹훅은 서명을 먼저 본다')
  const edited = spawnSync(process.execPath, [path.join(__dirname, '../plugin/hook.js')], {
    input: JSON.stringify({ session_id: 's1', hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: docPath(epics, epic) } }), encoding: 'utf8',
    env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: 't1', MILLER_CODE_EPICS: epics },
  })
  assert.equal(edited.status, 0, edited.stderr)
  assert.doesNotMatch(hook('s1', 'UserPromptSubmit'), /epic/)

  // 배정을 풀면 한 번 알리고, 배정하지 않은 세션은 아무것도 받지 않는다
  changeEpics(epics, (data) => { delete data.sessions.s1 })
  assert.match(hook('s1', 'UserPromptSubmit'), /no longer/)
  assert.doesNotMatch(hook('s1', 'UserPromptSubmit'), /epic/)
  assert.doesNotMatch(hook('s2', 'SessionStart'), /epic/)
})

test('완료 카드에서 보낸 추가 작업은 원래 카드와 이어진 새 카드가 된다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const say = (prompt) => {
    const out = spawnSync(process.execPath, [path.join(__dirname, '../plugin/hook.js')], { input: JSON.stringify({ session_id: 's1', hook_event_name: 'UserPromptSubmit', prompt }), encoding: 'utf8', env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: 't1' } })
    assert.equal(out.status, 0, out.stderr)
    return JSON.parse(out.stdout).hookSpecificOutput.additionalContext
  }
  say('버튼 만들어줘')
  changeCards(dir, 's1', (cards) => Object.assign(cards[0], { status: 'done', result: '버튼을 만들었다' }))

  const context = say('#1 추가 작업: 색도 바꿔줘\n파란색으로')
  assert.match(context, /follow-up to finished card c1 "버튼 만들어줘"/)
  assert.match(context, /new card c2, "waiting"/)
  assert.match(context, /c1 result: 버튼을 만들었다/)
  const [parent, card] = readCards(dir, 's1')
  assert.deepStrictEqual([parent.status, parent.followUps], ['done', ['c2']])
  assert.deepStrictEqual([card.status, card.title, card.body, card.parent], ['waiting', '색도 바꿔줘', '색도 바꿔줘\n파란색으로', 'c1'])

  // 없는 카드 번호면 보통 메시지로 받는다
  assert.match(say('#9 추가 작업: 뭔가'), /this message is card c3/)
  assert.equal(readCards(dir, 's1')[2].parent, undefined)
})

test('open_web_tab은 Miller Code가 집어 갈 웹 탭 요청 파일을 남긴다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const call = (args) => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, '../plugin/server.js')], {
    input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_web_tab', arguments: args } })}\n`,
    encoding: 'utf8', env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: '7' },
  }).stdout).result
  assert.match(call({ url: 'http://localhost:8099', mobile: true }).content[0].text, /web tab/)
  const files = fs.readdirSync(dir)
  assert.equal(files.length, 1)
  assert.match(files[0], /^web-open-7-\d+\.webopen$/)
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8')), { terminal: '7', url: 'http://localhost:8099', mobile: true })
  assert.equal(call({ url: 'file:///etc/passwd' }).isError, true)
  assert.equal(fs.readdirSync(dir).length, 1)
})

test('작업 취소는 카드를 지우고, 보충은 그 카드에 덧붙인다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const hook = (prompt) => {
    const out = spawnSync(process.execPath, [path.join(__dirname, '../plugin/hook.js')], { input: `${JSON.stringify({ session_id: 's1', hook_event_name: 'UserPromptSubmit', prompt })}\n`, encoding: 'utf8', env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: 't1', MILLER_CODE_EPICS: '' } })
    assert.equal(out.status, 0, out.stderr)
    return JSON.parse(out.stdout).hookSpecificOutput.additionalContext
  }
  const ids = () => readCards(dir, 's1').map((c) => c.id)
  hook('하나')
  hook('둘')
  assert.match(hook('#2 보충: 이것도'), /adds to the request of card c2/)
  assert.deepStrictEqual(readCards(dir, 's1')[1].additions, ['이것도'])
  assert.deepStrictEqual(ids(), ['c1', 'c2'])
  assert.match(hook('#2 작업 취소'), /cancelled card c2/)
  assert.deepStrictEqual(ids(), ['c1'])
  // 끝난 카드에 보낸 보충은 이어진 새 카드가 된다
  changeCards(dir, 's1', (cards) => { cards[0].status = 'done' })
  assert.match(hook('#1 보충: 더'), /follow-up to finished card c1/)
  assert.deepStrictEqual(readCards(dir, 's1')[0].followUps, ['c2'])
})

test('붙여넣기로 감싼 여러 줄 메시지도 추가 작업으로 알아본다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const hook = (prompt) => {
    const out = spawnSync(process.execPath, [path.join(__dirname, '../plugin/hook.js')], { input: `${JSON.stringify({ session_id: 's1', hook_event_name: 'UserPromptSubmit', prompt })}\n`, encoding: 'utf8', env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: 't1', MILLER_CODE_EPICS: '' } })
    assert.equal(out.status, 0, out.stderr)
    return JSON.parse(out.stdout).hookSpecificOutput.additionalContext
  }
  hook('하나')
  changeCards(dir, 's1', (cards) => { cards[0].status = 'done' })
  assert.match(hook('<pasted_content id="05bc">\n#1 추가 작업: 첫 줄\n둘째 줄\n</pasted_content id="05bc">'), /follow-up to finished card c1/)
  const [parent, child] = readCards(dir, 's1')
  assert.deepStrictEqual(parent.followUps, ['c2'])
  assert.equal(child.body, '첫 줄\n둘째 줄')
  // 사용자가 붙여 넣은 글에 말을 덧붙였으면 그대로 둔다
  hook('<pasted_content id="aa">\n#1 추가 작업: x\n</pasted_content id="aa">\n\n이거 뭐야')
  assert.equal(readCards(dir, 's1').length, 3)
  assert.equal(readCards(dir, 's1')[2].parent, undefined)
})

test('작업 중으로 옮기려면 작업 계획이 있어야 한다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  fs.writeFileSync(path.join(dir, 'terminal-t1'), 's1')
  changeCards(dir, 's1', (cards) => { cards.push({ id: 'c1', status: 'waiting', title: '하나' }) })
  const update = (args) => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, '../plugin/server.js')], {
    input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_card', arguments: { id: 'c1', ...args } } })}\n`,
    encoding: 'utf8', env: { ...process.env, MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: 't1' },
  }).stdout).result
  assert.match(update({ status: 'working' }).content[0].text, /plan is required/)
  assert.equal(readCards(dir, 's1')[0].status, 'waiting')
  assert.equal(update({ status: 'working', plan: '이렇게 한다' }).isError, undefined)
  assert.deepStrictEqual([readCards(dir, 's1')[0].status, readCards(dir, 's1')[0].plan], ['working', '이렇게 한다'])
})

test('여러 프로세스가 같은 카드 파일을 동시에 바꿔도 한쪽이 사라지지 않는다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const { spawn } = require('node:child_process')
  // 각 프로세스가 읽고, 잠깐 쉬고, 쓴다. 잠금이 없으면 거의 매번 겹쳐서 카드가 사라진다
  const script = `const { changeCards, addCard } = require(${JSON.stringify(path.join(__dirname, '../plugin/board'))})
for (let i = 0; i < 40; i++) changeCards(process.argv[1], 'race', (cards) => { addCard(cards, { title: process.argv[2] + i }); const t = Date.now(); while (Date.now() - t < 1); })`
  await Promise.all(['a', 'b', 'c'].map((who) => new Promise((resolve, reject) => {
    spawn(process.execPath, ['-e', script, dir, who], { stdio: 'inherit' }).on('exit', (code) => (code ? reject(new Error(`exit ${code}`)) : resolve()))
  })))
  const cards = readCards(dir, 'race')
  assert.equal(cards.length, 120)
  assert.equal(new Set(cards.map((c) => c.id)).size, 120)
  assert.ok(!fs.existsSync(path.join(dir, 'race.json.lock')))
})

test('여러 프로세스가 에픽 배정을 동시에 바꿔도 한쪽이 사라지지 않는다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const { spawn } = require('node:child_process')
  const script = `const { changeEpics } = require(${JSON.stringify(path.join(__dirname, '../plugin/epics'))})
for (let i = 0; i < 30; i++) changeEpics(process.argv[1], (data) => { data.sessions[process.argv[2] + i] = 'e1'; const t = Date.now(); while (Date.now() - t < 1); })`
  await Promise.all(['a', 'b', 'c', 'd'].map((who) => new Promise((resolve, reject) => {
    spawn(process.execPath, ['-e', script, dir, who], { stdio: 'inherit' }).on('exit', (code) => (code ? reject(new Error(`exit ${code}`)) : resolve()))
  })))
  const { readEpics } = require('../plugin/epics')
  assert.equal(Object.keys(readEpics(dir).sessions).length, 120)
  assert.ok(!fs.existsSync(path.join(dir, 'epics.json.lock')))
})
