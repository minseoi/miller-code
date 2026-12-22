const test = require('node:test')
const assert = require('node:assert')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { writeName, readNames } = require('../src/names')
const { listSessions, liveSessions } = require('../src/sessions')
const { saveTabs, loadTabs } = require('../src/tabs')

test('탭에서 돌던 Claude 대화는 이어 열고, 나머지는 셸로 되살린다', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  process.env.CLAUDE_CONFIG_DIR = root
  const children = []
  t.after(() => { children.forEach((c) => c.kill()); fs.rmSync(root, { recursive: true }) })
  fs.mkdirSync(path.join(root, 'sessions'))
  fs.mkdirSync(path.join(root, 'projects', '-w'), { recursive: true })
  // sh(터미널 역할) 아래의 sleep을 Claude로 등록한다.
  const claudeIn = async (id, talked) => {
    const shell = spawn('sh', ['-c', 'sleep 30 & echo $!; wait'])
    children.push(shell)
    const pid = Number(await new Promise((r) => shell.stdout.once('data', r)))
    children.push({ kill: () => process.kill(pid) })
    fs.writeFileSync(path.join(root, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd: '/w', kind: 'interactive' }))
    if (talked) fs.writeFileSync(path.join(root, 'projects', '-w', `${id}.jsonl`), JSON.stringify({ type: 'user', cwd: '/w', message: { content: '안녕' } }))
    return shell.pid
  }
  const tab = (name, pid, command) => ({ name, pid, command, content: '내용' })
  const opened = [
    tab('셸', process.pid),
    tab('대화', await claudeIn('s1', true), 'claude --x'),
    tab('직접 켬', await claudeIn('s2', true)),
    tab('대화 전', await claudeIn('s3', false), 'claude --x'),
    tab('끝난 Claude', process.pid, 'claude --x'),
  ]
  const live = liveSessions(opened.map((x) => x.pid))
  saveTabs(root, '/w', { active: 1, tabs: opened.map(({ pid, ...x }) => ({ ...x, session: live.get(pid) })) })
  const { active, tabs } = await loadTabs(root, '/w')
  assert.equal(active, 1)
  assert.deepStrictEqual(tabs.map((x) => [x.name, x.command, x.resume, x.content]), [
    ['셸', undefined, undefined, '내용'],
    ['대화', 'claude --x', 's1', ''],
    ['직접 켬', 'claude', 's2', ''],
    ['대화 전', 'claude --x', undefined, '내용'],
    ['끝난 Claude', undefined, undefined, '내용'],
  ])
  assert.deepStrictEqual(await loadTabs(root, '/다른 폴더'), { active: 0, tabs: [] })
})

test('살아 있는 터미널에는 다시 붙고, 다른 터미널에서 돌고 있는 세션은 또 열지 않는다', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(root, { recursive: true }))
  const s = (id) => ({ id, cwd: '/w' })
  saveTabs(root, '/w', { active: 0, tabs: [
    { name: '붙음', session: s('a'), terminal: 1 },
    { name: '이미 돎', session: s('b'), terminal: 9 },
  ] })
  const alive = new Map([[1, { meta: { space: '/w' } }], [2, { meta: { space: '/w', kind: 'Claude' } }], [3, { meta: { space: '/x' } }]])
  const { tabs } = await loadTabs(root, '/w', alive, new Set(['a', 'b']))
  assert.deepStrictEqual(tabs.map((x) => [x.name, x.attach]), [['붙음', 1], [undefined, 2]])
})

test('Miller Code에서 바꾼 이름을 쓰되, 그 뒤 Claude에서 /rename하면 그 이름을 따른다', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  process.env.CLAUDE_CONFIG_DIR = root
  t.after(() => fs.rmSync(root, { recursive: true }))
  const names = path.join(root, 'names.json')
  const log = path.join(root, 'projects', '-w', 's.jsonl')
  fs.mkdirSync(path.dirname(log), { recursive: true })
  const append = (entry) => fs.appendFileSync(log, `${JSON.stringify(entry)}\n`)
  const title = async () => (await listSessions('/w', readNames(names)))[0].title
  append({ type: 'user', cwd: '/w', message: { content: '질문' } })
  writeName(names, 's', '내 이름')
  assert.equal(await title(), '내 이름')
  append({ type: 'ai-title', aiTitle: '자동 제목' })
  assert.equal(await title(), '내 이름')
  append({ type: 'custom-title', customTitle: '클로드 이름' })
  assert.equal(await title(), '클로드 이름')
  writeName(names, 's', '다시 내 이름', '클로드 이름')
  assert.equal(await title(), '다시 내 이름')
})
