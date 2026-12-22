const test = require('node:test')
const assert = require('node:assert')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { actions, layoutGraph } = require('../src/git')

test('변경을 골라 커밋하고, 브랜치를 오가고, 원격과 주고받는다', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-')))
  t.after(() => fs.rmSync(root, { recursive: true }))
  fs.writeFileSync(path.join(root, 'config'), '[user]\nname = 시험\nemail = t@example.com\n[init]\ndefaultBranch = main\n[pull]\nrebase = false\n')
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: path.join(root, 'config'), GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: root })
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })
  const [a, b, remote] = ['a', 'b', 'remote.git'].map((name) => path.join(root, name))
  fs.mkdirSync(path.join(a, 'sub'), { recursive: true })
  const write = (dir, name, text) => fs.writeFileSync(path.join(dir, name), text)
  const load = (dir) => actions.load(dir, 100)
  const files = async (dir) => (await load(dir)).files.map((f) => `${f.state}${f.staged ? 's' : ''}${f.unstaged ? 'u' : ''} ${f.path}`)

  assert.equal(await load(a), null)
  git(a, 'init')
  write(a, '한글 파일.txt', '1\n')
  write(a, 'star*.txt', '1\n')
  write(a, 'star1.txt', '1\n')
  assert.deepEqual((await load(a)).commits, [])
  await actions.stage(a, ['star*.txt', '한글 파일.txt'])
  assert.deepEqual((await files(a)).sort(), ['As star*.txt', 'As 한글 파일.txt', 'U'.concat('u star1.txt')].sort())
  await actions.unstage(a, ['star*.txt']) // 첫 커밋 전에도 뺄 수 있다
  assert.ok((await files(a)).includes('Uu star*.txt'))
  await actions.stage(path.join(a, 'sub'), ['star*.txt', 'star1.txt']) // 하위 폴더를 열어도 경로는 저장소 기준이다
  await actions.commit(a, '# 첫 커밋\n\n본문')
  let state = await load(a)
  assert.deepEqual([state.files, state.branch, state.commits[0].subject, state.commits[0].author], [[], 'main', '# 첫 커밋', '시험'])

  write(a, '한글 파일.txt', '2\n')
  await actions.stage(a, ['한글 파일.txt'])
  write(a, '한글 파일.txt', '3\n')
  git(a, 'mv', 'star1.txt', '새 이름.txt')
  assert.deepEqual((await files(a)).sort(), ['Rs 새 이름.txt', 'Msu 한글 파일.txt'].sort())
  assert.equal((await load(a)).files.find((f) => f.from).from, 'star1.txt')
  await assert.rejects(actions.commit(a, '  '), /empty commit message/i)
  await actions.commit(a, '둘째')
  assert.deepEqual(await files(a), ['Mu 한글 파일.txt'])

  await assert.rejects(actions.push(a), /원격 저장소가 없습니다/)
  git(root, 'init', '--bare', remote)
  git(a, 'remote', 'add', 'origin', remote)
  await actions.push(a)
  assert.equal((await load(a)).upstream, 'origin/main')
  git(root, 'clone', remote, b)
  write(b, 'b.txt', '1\n')
  await actions.stage(b, ['b.txt'])
  await actions.commit(b, 'b의 커밋')
  assert.equal((await load(b)).ahead, 1)
  await actions.push(b)
  await actions.createBranch(b, 'feature/x')
  await actions.push(b)
  await assert.rejects(actions.createBranch(b, '--force'), /올바르지 않습니다/)

  await actions.fetch(a)
  state = await load(a)
  assert.deepEqual([state.behind, state.branches], [1, { local: ['main'], remote: ['origin/feature/x'] }])
  await actions.pull(a)
  assert.equal((await load(a)).behind, 0)
  await actions.switchToRemote(a, 'origin/feature/x')
  assert.deepEqual([(await load(a)).branch, (await load(a)).upstream], ['feature/x', 'origin/feature/x'])
  await actions.switchTo(a, 'main')
  assert.equal((await actions.load(a, 2)).more, true)
})

test('그래프의 선이 갈라졌다가 합쳐진다', () => {
  // m은 a와 b를 합친 커밋, 둘 다 r에서 갈라졌다
  const rows = layoutGraph([['m', 'a', 'b'], ['b', 'r'], ['a', 'r'], ['r']].map(([hash, ...parents]) => ({ hash, parents })))
  assert.deepEqual(rows.map(({ column, top, pass, bottom }) => ({ column, top, pass, bottom })), [
    { column: 0, top: [], pass: [], bottom: [0, 1] },
    { column: 1, top: [1], pass: [0], bottom: [1] },
    { column: 0, top: [0], pass: [1], bottom: [1] },
    { column: 1, top: [1], pass: [], bottom: [] },
  ])
})
