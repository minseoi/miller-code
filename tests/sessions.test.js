const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { listSessions } = require('../src/sessions')

test('작업 폴더의 세션만 제목과 함께 최신순으로 돌려준다', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  process.env.CLAUDE_CONFIG_DIR = root
  t.after(() => fs.rmSync(root, { recursive: true }))
  const dir = path.join(root, 'projects', '-w---')
  fs.mkdirSync(dir, { recursive: true })
  const write = (id, time, ...entries) => {
    const file = path.join(dir, `${id}.jsonl`)
    fs.writeFileSync(file, entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n'))
    fs.utimesSync(file, time, time)
  }
  const user = (content, cwd = '/w/작업', extra) => ({ type: 'user', cwd, message: { content }, ...extra })

  write('prompt', 1, user('메타', undefined, { isMeta: true }), user('<command-name>/clear'), user([{ type: 'text', text: '첫\n질문' }]), '{"잘린')
  write('ai', 2, user('질문'), { type: 'ai-title', aiTitle: '이전' }, { type: 'ai-title', aiTitle: '최신' })
  write('custom', 3, user('질문'), { type: 'custom-title', customTitle: '직접 지정' }, { type: 'ai-title', aiTitle: '자동' })
  write('other', 4, user('이름이 겹치는 다른 폴더', '/w/문서'))
  write('auto', 5, user('자동 호출', undefined, { entrypoint: 'sdk-cli' }))
  write('empty', 6, { type: 'mode' })

  assert.deepStrictEqual((await listSessions('/w/작업')).map((s) => [s.id, s.title]),
    [['custom', '직접 지정'], ['ai', '최신'], ['prompt', '첫 질문']])
  assert.deepStrictEqual(await listSessions('/없음'), [])
})
