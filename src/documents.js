// 텍스트 탭의 저장과 다시 읽기
const fs = require('node:fs')
const path = require('node:path')
const { checkName, decode } = require('./files')

async function readDocument(file) {
  try {
    return decode(await fs.promises.readFile(file))
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

function documentPath(dir, name) {
  const trimmed = checkName(name)
  return path.join(dir, path.extname(trimmed) ? trimmed : `${trimmed}.md`)
}

// base는 마지막으로 읽거나 저장한 내용(새 파일이면 null). 그 뒤 디스크가 바뀌었으면 덮어쓰지 않고 알린다.
async function saveDocument({ file, content, base, force }) {
  if (!force) {
    const disk = await readDocument(file)
    if (disk !== null && disk !== base) return { conflict: true }
  }
  // 편집기는 줄바꿈을 \n으로 다루므로, \r\n을 쓰던 파일은 그대로 되돌려 쓴다.
  const crlf = (await fs.promises.readFile(file).catch(() => Buffer.alloc(0))).includes('\r\n')
  await fs.promises.writeFile(file, crlf ? content.replaceAll('\n', '\r\n') : content)
  return { file, name: path.basename(file) }
}

module.exports = { readDocument, documentPath, saveDocument }
