const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { trashLinux } = require('../src/trash')

test('헤드리스 서버에서는 freedesktop 휴지통으로 옮기고, 이름이 겹치면 번호를 붙인다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-code-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const before = process.env.XDG_DATA_HOME
  process.env.XDG_DATA_HOME = path.join(dir, 'data')
  t.after(() => { if (before === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = before })
  const trashDir = path.join(dir, 'data/Trash')

  for (const content of ['하나', '둘']) {
    fs.writeFileSync(path.join(dir, 'a b.md'), content)
    await trashLinux(path.join(dir, 'a b.md'))
  }
  assert.ok(!fs.existsSync(path.join(dir, 'a b.md')))
  assert.deepStrictEqual(fs.readdirSync(path.join(trashDir, 'files')).sort(), ['a b 2.md', 'a b.md'])
  assert.equal(fs.readFileSync(path.join(trashDir, 'files/a b 2.md'), 'utf8'), '둘')
  assert.match(fs.readFileSync(path.join(trashDir, 'info/a b.md.trashinfo'), 'utf8'), new RegExp(`^\\[Trash Info\\]\\nPath=${encodeURI(path.join(dir, 'a b.md'))}\\nDeletionDate=\\d{4}-`))
})
