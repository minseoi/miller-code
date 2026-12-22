// Miller Code에서 바꾼 Claude 세션 이름. Claude의 대화 파일은 건드리지 않고 따로 적어 둔다.
const fs = require('node:fs')

function readNames(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(err)
    return {}
  }
}

// base는 이름을 바꿀 당시 Claude 쪽에서 직접 지정돼 있던 이름이다.
function writeName(file, id, name, base = null) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...readNames(file), [id]: { name, base } }), { mode: 0o600 })
  fs.renameSync(`${file}.tmp`, file)
}

// 사이드바와 탭은 반드시 이 함수로 제목을 정한다.
// 그 뒤 Claude에서 /rename을 했다면(base가 달라짐) 나중에 바꾼 그 이름을 따른다.
function titleOf(names, id, session) {
  const own = Object.hasOwn(names, id) ? names[id] : null
  return own && own.base === (session?.customTitle ?? null) ? own.name : session?.title
}

module.exports = { readNames, writeName, titleOf }
