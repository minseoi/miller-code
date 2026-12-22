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

// alive는 터미널 호스트에 아직 살아 있는 터미널(id -> { meta })이다. 그런 탭은 새로 열지 않고 다시 붙는다(attach).
// running은 그 터미널들에서 지금 돌고 있는 Claude 세션이다. 이미 돌고 있는 세션을 또 이어 열면 한 대화가 둘로 갈린다.
async function loadTabs(dir, folder, alive = new Map(), running = new Set()) {
  let state
  try {
    state = JSON.parse(await fs.promises.readFile(fileFor(dir, folder), 'utf8'))
  } catch (err) {
    if (err.code !== 'ENOENT') console.error(err)
    state = { active: 0, tabs: [] }
  }
  const restored = await Promise.all(state.tabs.map(async ({ session, command, terminal, ...tab }) => {
    // 다시 붙지 못하면(그새 끝났으면) 아래 내용대로 새로 연다.
    const attach = alive.has(terminal) ? { attach: terminal } : {}
    if (!session) return { ...tab, ...attach } // Claude가 이미 끝나 있던 탭은 셸로 연다
    if (!attach.attach && running.has(session.id)) return null // 다른 터미널에서 돌고 있으면 그 터미널을 붙인다(아래)
    if (await findSession(session)) {
      // 직접 입력해 켠 Claude에는 bypass 설정을 붙이지 않는다.
      return { ...tab, ...attach, content: '', command: command || 'claude', resume: session.id, cwd: session.cwd }
    }
    return { ...tab, ...attach, command } // 아직 대화가 없던 세션은 이어 열 수 없어 새로 시작한다
  }))
  const tabs = restored.filter(Boolean)
  // 탭을 저장하기 전에 앱이 꺼졌던 터미널도 이 작업 공간의 것이면 탭으로 붙인다.
  const saved = new Set(tabs.map((t) => t.attach))
  for (const [id, { meta }] of alive) {
    if (meta?.space === folder && !saved.has(id)) tabs.push({ area: 'main', kind: meta.kind ?? '터미널', attach: id })
  }
  return { ...state, tabs }
}

module.exports = { saveTabs, loadTabs }
