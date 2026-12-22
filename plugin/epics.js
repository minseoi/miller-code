// 작업 폴더별 에픽. Miller Code 화면이 만들고 배정하며, 훅이 읽어 Claude에게 안내 문서를 건넨다.
// epics.json: { epics: [{ id, title }], sessions: { 세션 ID: 에픽 ID } }, 안내 문서는 <제목>.md
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const epicsDir = (root, folder) => path.join(root, crypto.createHash('sha1').update(folder.normalize('NFC')).digest('hex').slice(0, 16))
const docPath = (dir, epic) => path.join(dir, `${epic.title}.md`)

function readEpics(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'epics.json'), 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') return { epics: [], sessions: {} }
    throw err
  }
}

// ponytail: changeCards와 같이 잠금 없이 읽고 바꿔 쓴다.
function changeEpics(dir, change) {
  const data = readEpics(dir)
  const result = change(data)
  const file = path.join(dir, 'epics.json')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(data), { mode: 0o600 })
  fs.renameSync(`${file}.${process.pid}.tmp`, file)
  return result
}

const readDoc = (dir, epic) => {
  try { return fs.readFileSync(docPath(dir, epic), 'utf8') } catch { return '' }
}

module.exports = { epicsDir, docPath, readEpics, changeEpics, readDoc }
