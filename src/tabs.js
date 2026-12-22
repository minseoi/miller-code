// 작업 폴더별로 열려 있던 탭을 저장하고 되살린다.
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { findSession } = require('./sessions')

const fileFor = (dir, folder) => path.join(dir, `${createHash('sha256').update(folder).digest('hex')}.json`)

// tabs[].session은 그 탭에서 돌고 있던 Claude 세션이다. 창이 닫히는 순간에도 끝나야 해서 동기로 처리한다.
function saveTabs(dir, folder, state) {
  const file = fileFor(dir, folder)
  fs.mkdirSync(dir, { recursive: true })
  // 터미널 내용에 비밀번호나 토큰이 있을 수 있으므로 본인만 읽게 한다.
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 })
  fs.renameSync(`${file}.tmp`, file)
}

async function loadTabs(dir, folder) {
  let state
  try {
    state = JSON.parse(await fs.promises.readFile(fileFor(dir, folder), 'utf8'))
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(err)
    return { active: 0, tabs: [] }
  }
  const tabs = await Promise.all(state.tabs.map(async ({ session, command, ...tab }) => {
    if (!session) return tab // Claude가 이미 끝나 있던 탭은 셸로 연다
    if (await findSession(session)) {
      // 직접 입력해 켠 Claude에는 bypass 설정을 붙이지 않는다.
      return { ...tab, content: '', command: command || 'claude', resume: session.id, cwd: session.cwd }
    }
    return { ...tab, command } // 아직 대화가 없던 세션은 이어 열 수 없어 새로 시작한다
  }))
  return { ...state, tabs }
}

module.exports = { saveTabs, loadTabs }
