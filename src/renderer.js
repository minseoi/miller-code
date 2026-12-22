const $ = (id) => document.getElementById(id)
const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

// ── 작업 폴더 ──────────────────────────────────────────────

let currentFolder = null
const restoredFolders = new Set() // 복원이 끝나 저장해도 되는 폴더

// 폴더를 바꿔도 이미 열린 터미널은 그대로 두고, 새 터미널부터 새 폴더에서 연다.
async function openFolder(recent) {
  $('welcome-error').hidden = true
  let folder
  try {
    folder = await millerCode.openFolder(recent?.path)
  } catch (err) {
    console.error(err)
    $('welcome-error').textContent = `‘${recent?.name ?? '선택한 폴더'}’ 폴더를 열 수 없습니다. 옮겼거나 삭제했는지 확인하세요.`
    $('welcome-error').hidden = false
    return
  }
  if (!folder) return
  localStorage.setItem('recentFolders', JSON.stringify([folder, ...recentFolders().filter((f) => f.path !== folder.path)].slice(0, 8)))
  document.title = `${folder.name} — Miller Code`
  $('welcome').hidden = true
  $('workspace').hidden = false
  $('sessions').replaceChildren()
  showSessions()
  currentFolder = folder.path
  $('folder-name').textContent = folder.name
  $('folder-name').title = folder.path
  refreshGit()
  refreshFiles()
  await restoreTabs(folder.path)
}

async function restoreTabs(folder) {
  const open = [...tabs].find(([, t]) => t.folder === folder && t.area === 'main')
  if (open) return activate(open[0])
  const saved = restoredFolders.has(folder) ? { tabs: [] } : await millerCode.loadTabs(folder)
  const ids = []
  for (const tab of saved.tabs) ids.push(tab.kind === '텍스트' ? newText({ ...tab, folder }) : await newTab({ ...tab, folder }))
  if (tabs.has(ids[saved.floatActive])) activate(ids[saved.floatActive])
  const main = ids.filter((id) => tabs.get(id)?.area === 'main')
  if (main.length) activate(main.includes(ids[saved.active]) ? ids[saved.active] : main[0])
  else await newTab({ folder })
  if (saved.floatOpen && areas.float.active) {
    openFloat()
    if (!floatMaximized()) activate(areas.main.active)
  }
  restoredFolders.add(folder)
  await refreshSessions()
}

function tabStates() {
  return Object.fromEntries([...restoredFolders].map((folder) => {
    const own = [...tabs].filter(([, t]) => t.folder === folder)
    return [folder, {
      active: own.findIndex(([id]) => id === areas.main.active),
      floatActive: own.findIndex(([id]) => id === areas.float.active),
      floatOpen: floatOpen(),
      tabs: own.map(([id, t]) => {
        if (t.saved !== undefined) return { id, area: t.area, name: t.name, kind: t.kind, content: t.term.getText(), file: t.file, saved: t.saved, rich: t.term.isRich() }
        t.content ??= t.serialize.serialize({ scrollback: 1000, excludeAltBuffer: true, excludeModes: true })
        return { id, area: t.area, name: t.name, kind: t.kind, command: t.command, content: t.content, cols: t.term.cols }
      }),
    }]
  }))
}
// 정상 종료는 beforeunload에서, 강제 종료는 주기 저장으로 대비한다.
setInterval(() => { if (restoredFolders.size) millerCode.saveTabs(tabStates()) }, 10000)
addEventListener('beforeunload', () => { if (restoredFolders.size) millerCode.saveTabsSync(tabStates()) })

const recentFolders = () => JSON.parse(localStorage.getItem('recentFolders') ?? '[]')
$('recent').hidden = recentFolders().length === 0
$('recent-list').append(...recentFolders().map((folder) => {
  const button = el('button')
  button.title = folder.path
  button.append(el('span', '', folder.name), el('span', 'path', folder.path))
  button.onclick = () => openFolder(folder)
  const item = el('li')
  item.append(button)
  return item
}))

// ── 터미널 탭 ──────────────────────────────────────────────

const tabs = new Map() // id -> { area, folder, kind, name, session, sessionTitle, command, content, tab, select, pane, term, fit, serialize }
// 텍스트 탭은 command, content, fit, serialize 대신 file, saved를 가지고, term에 편집기가 들어간다.
// 메인과 플로팅 워크스페이스는 같은 탭 코드를 쓰고, 보이는 탭만 따로 가진다.
const areas = {
  main: { tabs: $('tabs'), panes: $('terminals'), active: null },
  float: { tabs: $('float-tabs'), panes: $('float-terminals'), active: null },
}
let activeId = null // 두 영역을 통틀어 마지막으로 쓴 탭
const tabCounts = {}

// Claude가 돌고 있는 탭은 사이드바와 같은 세션 제목을, 아니면 탭 자체 이름을 보여준다.
const tabTitle = (t) => t.sessionTitle ?? t.name
function showTitle(t) {
  t.select.textContent = tabTitle(t)
  t.select.title = t.file ?? tabTitle(t)
}

function numberedName(kind, name) {
  if (!name) return `${kind} ${tabCounts[kind] = (tabCounts[kind] ?? 0) + 1}`
  const [, number] = name.match(new RegExp(`^${kind} (\\d+)$`)) ?? [] // 새 탭 번호가 겹치지 않게 이어서 센다
  tabCounts[kind] = Math.max(tabCounts[kind] ?? 0, Number(number ?? 0))
  return name
}

function addTab(id, options) {
  const tab = el('div', 'tab')
  const select = el('button', 'tab-select')
  select.setAttribute('role', 'tab')
  select.onclick = () => activate(id)
  const close = el('button', 'tab-close', '×')
  close.setAttribute('aria-label', '탭 닫기')
  close.title = '닫기'
  close.onclick = () => confirmClose(id)
  tab.oncontextmenu = (e) => {
    e.preventDefault()
    if (t.file) return // 저장한 문서의 탭 이름은 파일 이름이다
    menuTabId = id
    $('tab-menu').style.left = `${Math.min(e.clientX, innerWidth - 150)}px`
    $('tab-menu').style.top = `${e.clientY}px`
    $('tab-menu').showPopover()
  }
  tab.append(select, close)
  areas[options.area].tabs.append(tab)

  const pane = el('div', 'pane')
  areas[options.area].panes.append(pane)
  pane.addEventListener('focusin', () => { activeId = id })
  const t = { ...options, session: null, sessionTitle: null, tab, select, pane }
  tabs.set(id, t)
  showTitle(t)
  return t
}

// name, content, cols, resume, cwd는 저장된 탭을 되살릴 때만 넘어온다.
async function newTab({ area = 'main', kind = '터미널', command, folder = currentFolder, name, content, cols, resume, cwd } = {}) {
  if (!floatEnabled()) area = 'main' // 플로팅에 있던 탭도 메인에서 되살린다
  const term = new Terminal({
    cols: cols ?? 80,
    fontFamily: '"MesloLGS NF", Menlo, Consolas, monospace', // 셸 테마(powerlevel10k)의 아이콘은 Nerd Font에만 있다
    fontSize: 13,
    cursorBlink: true,
    scrollback: 10000,
    theme: { background: '#16181b', foreground: '#d9dce1', cursor: '#e2a65a', selectionBackground: '#3d4652' },
  })
  // 저장할 때의 폭으로 먼저 써야 줄바꿈이 맞는다. 화면 폭에는 아래 fit이 다시 맞춘다.
  if (content) await new Promise((done) => term.write(`${content}\x1b[0m\r\n\x1b[2m── 이전 터미널 내용 ──\x1b[0m\r\n`, done))
  const id = await millerCode.createTerminal({ command, resume, cwd: cwd ?? folder })
  const fit = new FitAddon.FitAddon()
  term.loadAddon(fit)
  const serialize = new SerializeAddon.SerializeAddon()
  term.loadAddon(serialize)
  term.onData((data) => millerCode.write(id, data))
  term.onResize(({ cols, rows }) => millerCode.resize(id, cols, rows))
  const { pane } = addTab(id, { area, folder, kind, name: numberedName(kind, name), command, content: null, term, fit, serialize })
  activate(id)
  term.open(pane)
  fit.fit()
  millerCode.resize(id, term.cols, term.rows)
  term.focus()
  return id
}

function activate(id) {
  const current = tabs.get(id)
  if (!current) return
  // 최대화된 플로팅 창에 가려 메인 탭이 바뀐 걸 볼 수 없으면 비켜 준다.
  if (current.area === 'main' && floatOpen() && floatMaximized()) minimizeFloat()
  activeId = areas[current.area].active = id
  for (const [key, t] of tabs) {
    if (t.area !== current.area) continue
    const active = key === id
    t.tab.classList.toggle('active', active)
    t.select.setAttribute('aria-selected', active)
    t.pane.classList.toggle('active', active)
  }
  $('no-terminal').hidden = areas.main.active !== null
  current.tab.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  if (!current.term?.element) return
  current.fit?.fit()
  current.term.focus()
}

let menuTabId = null
function renameTab(id) {
  const t = tabs.get(id)
  if (!t || t.select.hidden) return
  const input = el('input', 'tab-rename')
  input.value = tabTitle(t)
  input.maxLength = 60
  input.setAttribute('aria-label', '탭 이름')
  let done = false
  const finish = (save) => {
    if (done) return // input을 지울 때 blur가 한 번 더 온다
    done = true
    const name = input.value.trim()
    input.remove()
    t.select.hidden = false
    if (save && name && name !== tabTitle(t)) applyName(id, t, name)
  }
  input.onblur = () => finish(true)
  input.onkeydown = (e) => {
    if (e.isComposing || !['Enter', 'Escape'].includes(e.key)) return // 한글 조합 중의 Enter는 글자 확정용
    e.preventDefault() // 막지 않으면 포커스를 받은 터미널에 Enter가 입력된다
    finish(e.key === 'Enter')
    tabs.get(activeId)?.term.focus()
  }
  t.select.hidden = true
  t.tab.prepend(input)
  input.select()
  input.focus()
}

async function applyName(id, t, name) {
  t.select.textContent = name // 저장을 기다리는 동안 옛 이름이 보이지 않게 한다
  try {
    if (!await millerCode.renameSession(id, name)) t.name = name
  } catch (err) {
    console.error(err)
  }
  await refreshSessions()
  showTitle(t)
}

function removeTab(id) {
  const t = tabs.get(id)
  if (!t) return
  const area = areas[t.area]
  const ids = [...tabs.keys()].filter((key) => tabs.get(key).area === t.area)
  const index = ids.indexOf(id)
  t.term.dispose()
  t.tab.remove()
  t.pane.remove()
  tabs.delete(id)
  if (closingId === id && $('confirm').open) $('confirm').close('cancel')
  if (area.active !== id) return
  area.active = null
  const next = ids[index + 1] ?? ids[index - 1]
  if (next) return activate(next)
  if (t.area === 'float') return minimizeFloat()
  $('no-terminal').hidden = false
  activeId = floatOpen() ? areas.float.active : null
}

let closingId = null
async function confirmClose(id) {
  const t = tabs.get(id)
  if (!t || document.querySelector('dialog[open]')) return
  const text = t.saved !== undefined
  closingId = id
  const ok = (text && !isDirty(t)) || await ask(`‘${tabTitle(t)}’ 탭을 닫을까요?`, text ? '저장하지 않은 내용이 사라집니다.' : '이 터미널에서 실행 중인 작업이 종료됩니다.', '닫기')
  closingId = null
  if (!ok) return
  if (!text) millerCode.kill(id)
  removeTab(id)
}

function ask(title, detail, action) {
  $('confirm-title').textContent = title
  $('confirm-detail').textContent = detail
  $('confirm-ok').textContent = action
  $('confirm').returnValue = 'cancel'
  $('confirm').showModal()
  return new Promise((done) => {
    $('confirm').onclose = () => {
      tabs.get(activeId)?.term.focus()
      done($('confirm').returnValue === 'ok')
    }
  })
}

millerCode.onData((id, data) => {
  const t = tabs.get(id)
  if (!t) return
  t.term.write(data, () => { t.content = null }) // 저장해 둔 내용은 다음 저장 때 다시 만든다
})
millerCode.onExit(removeTab)

// 창 크기나 사이드바 폭이 바뀌면 보이는 터미널을 다시 맞춘다.
for (const area of Object.values(areas)) {
  new ResizeObserver(() => tabs.get(area.active)?.fit?.fit()).observe(area.panes)
}

// ── 플로팅 워크스페이스 ────────────────────────────────────

const FLOAT_MIN = { width: 360, height: 220 }
const floatEnabled = () => localStorage.getItem('floatEnabled') === '1'
const floatOpen = () => !$('float').classList.contains('minimized')
const floatMaximized = () => $('float').classList.contains('maximized')
let floatRect = JSON.parse(localStorage.getItem('floatRect') ?? 'null')

// 움직일 수 있는 범위: 창 제목 줄 아래부터 하단바 위까지
function floatBounds() {
  const top = document.querySelector('#main header').offsetHeight || 42
  return { top, width: innerWidth, height: innerHeight - top - (document.querySelector('footer').offsetHeight || 26) }
}

function layoutFloat() {
  const bounds = floatBounds()
  floatRect ??= { x: innerWidth - 740, y: bounds.top + bounds.height - 480, width: 720, height: 420 }
  const width = Math.min(Math.max(floatRect.width, FLOAT_MIN.width), bounds.width)
  const height = Math.min(Math.max(floatRect.height, FLOAT_MIN.height), bounds.height)
  const shown = floatMaximized() ? { x: 0, y: bounds.top, width: bounds.width, height: bounds.height } : {
    x: Math.min(Math.max(floatRect.x, 0), bounds.width - width),
    y: Math.min(Math.max(floatRect.y, bounds.top), bounds.top + bounds.height - height),
    width,
    height,
  }
  Object.assign($('float').style, { left: `${shown.x}px`, top: `${shown.y}px`, width: `${shown.width}px`, height: `${shown.height}px` })
  return shown
}

function openFloat() {
  layoutFloat()
  $('float').classList.remove('minimized')
  $('float').inert = false
  $('open-float').hidden = true
  if (areas.float.active) activate(areas.float.active)
  else newTab({ area: 'float' })
}

// 숨기기만 하고 터미널은 계속 돌아간다.
function minimizeFloat() {
  $('float').classList.add('minimized')
  $('float').inert = true
  $('open-float').hidden = !floatEnabled()
  activeId = areas.main.active
  tabs.get(activeId)?.term.focus()
}

// 끄면 플로팅에 있던 탭은 실행 중인 채로 메인으로 옮긴다.
function enableFloat(enabled) {
  localStorage.setItem('floatEnabled', enabled ? '1' : '')
  if (enabled) {
    $('open-float').hidden = floatOpen()
    return
  }
  const moved = [...tabs].filter(([, t]) => t.area === 'float')
  for (const [id, t] of moved) {
    t.area = 'main'
    t.tab.classList.remove('active')
    t.pane.classList.remove('active')
    areas.main.tabs.append(t.tab)
    areas.main.panes.append(t.pane)
    tabs.delete(id) // 저장 순서를 화면의 탭 순서와 맞춘다
    tabs.set(id, t)
  }
  areas.float.active = null
  areas.main.active ??= moved[0]?.[0] ?? null
  minimizeFloat()
  activate(areas.main.active)
}

function maximizeFloat(maximized) {
  $('float').classList.toggle('maximized', maximized)
  const label = maximized ? '이전 크기로' : '최대화'
  $('float-maximize').title = label
  $('float-maximize').setAttribute('aria-label', label)
  localStorage.setItem('floatMaximized', maximized ? '1' : '')
  layoutFloat()
}

// handle을 끄는 동안 시작 위치에서 움직인 만큼을 change에 넘긴다.
function onDrag(handle, change) {
  let start = null
  handle.addEventListener('mousedown', (e) => { if (e.target === handle) e.preventDefault() })
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target !== handle || floatMaximized()) return
    start = { x: e.clientX, y: e.clientY, rect: layoutFloat() }
    handle.setPointerCapture(e.pointerId)
  })
  handle.addEventListener('pointermove', (e) => {
    if (!start || !handle.hasPointerCapture(e.pointerId)) return
    floatRect = change(start.rect, e.clientX - start.x, e.clientY - start.y)
    floatRect = layoutFloat()
  })
  handle.addEventListener('lostpointercapture', () => {
    start = null
    localStorage.setItem('floatRect', JSON.stringify(floatRect))
  })
}

const floatHeader = document.querySelector('#float header')
onDrag(floatHeader, (rect, dx, dy) => ({ ...rect, x: rect.x + dx, y: rect.y + dy }))
floatHeader.ondblclick = (e) => { if (e.target === floatHeader) maximizeFloat(!floatMaximized()) }

for (const edge of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) {
  const handle = el('div', 'edge')
  handle.dataset.edge = edge
  $('float').append(handle)
  onDrag(handle, (rect, dx, dy) => {
    const bounds = floatBounds()
    const right = rect.x + rect.width
    const bottom = rect.y + rect.height
    const next = { ...rect }
    // 끌지 않는 반대쪽 변은 제자리에 있어야 한다.
    if (edge.includes('e')) next.width = Math.min(rect.width + dx, bounds.width - rect.x)
    if (edge.includes('s')) next.height = Math.min(rect.height + dy, bounds.top + bounds.height - rect.y)
    if (edge.includes('w')) {
      next.x = Math.min(Math.max(rect.x + dx, 0), right - FLOAT_MIN.width)
      next.width = right - next.x
    }
    if (edge.includes('n')) {
      next.y = Math.min(Math.max(rect.y + dy, bounds.top), bottom - FLOAT_MIN.height)
      next.height = bottom - next.y
    }
    return next
  })
}
addEventListener('resize', layoutFloat)
$('open-float').onclick = openFloat
$('float-minimize').onclick = minimizeFloat
$('float-maximize').onclick = () => maximizeFloat(!floatMaximized())
$('float-new-tab').onclick = () => newTab({ area: 'float' })
maximizeFloat(localStorage.getItem('floatMaximized') === '1')
$('open-float').hidden = !floatEnabled()

// ── 설정 ───────────────────────────────────────────────────

const claudeProgram = () => localStorage.getItem('claudeProgram') || 'claude'
const newClaude = () => {
  const program = claudeProgram()
  newTab({ kind: 'Claude', command: /claude/i.test(program) ? `${program} --dangerously-skip-permissions` : program })
}

function showSettingsTab(name) {
  for (const tab of ['agent', 'lab']) {
    $(tab).hidden = tab !== name
    $(`${tab}-tab`).setAttribute('aria-selected', tab === name)
  }
}
$('agent-tab').onclick = () => showSettingsTab('agent')
$('lab-tab').onclick = () => showSettingsTab('lab')

function openSettings() {
  showSettingsTab('agent')
  $('claude-program').value = claudeProgram()
  $('float-enabled').checked = floatEnabled()
  $('settings').returnValue = ''
  $('settings').showModal()
}
$('settings').onclose = () => {
  if ($('settings').returnValue === 'save') {
    localStorage.setItem('claudeProgram', $('claude-program').value.trim())
    if ($('float-enabled').checked !== floatEnabled()) enableFloat($('float-enabled').checked)
  }
  tabs.get(activeId)?.term.focus()
}

// ── 하단바: 시스템 사용량 ──────────────────────────────────

const gigabytes = (bytes) => (bytes / 1024 ** 3).toFixed(1)
async function refreshUsage() {
  const { cpu, memoryUsed, memoryTotal } = await millerCode.usage()
  $('usage-cpu').textContent = `CPU ${Math.round(cpu * 100)}%`
  $('usage-memory').textContent = `RAM ${gigabytes(memoryUsed)} / ${gigabytes(memoryTotal)} GB`
}
refreshUsage()
setInterval(refreshUsage, 2000)

// ── 사이드바: 세션 목록 ────────────────────────────────────

const timeFormat = new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function toggleSidebar() {
  $('sidebar').hidden = !$('sidebar').hidden
  $('toggle-sidebar').setAttribute('aria-expanded', !$('sidebar').hidden)
  refreshSessions()
}

// 최소·최대 너비는 CSS의 clamp가 정한다.
function makeResizable(handle, panel, key, widthAt) {
  const resize = (width) => {
    panel.style.setProperty('--width', `${width}px`)
    localStorage.setItem(key, panel.offsetWidth)
  }
  if (localStorage.getItem(key)) panel.style.setProperty('--width', `${localStorage.getItem(key)}px`)
  handle.onmousedown = (e) => e.preventDefault() // 넓히는 동안 커서 밑으로 온 카드가 대신 끌리지 않게 한다
  handle.onpointerdown = (e) => { if (e.button === 0) handle.setPointerCapture(e.pointerId) }
  handle.onpointermove = (e) => { if (handle.hasPointerCapture(e.pointerId)) resize(widthAt(e.clientX)) }
  handle.onkeydown = (e) => {
    const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key]
    if (step) resize(panel.offsetWidth + widthAt(step) - widthAt(0)) // 오른쪽 패널은 왼쪽으로 갈수록 넓어진다
  }
}
makeResizable($('resizer'), $('sidebar'), 'sidebarWidth', (x) => x)

function showSessions() {
  $('session-view').hidden = false
  $('board-view').hidden = true
  refreshSessions()
}

let request = 0
async function refreshSessions() {
  if ($('workspace').hidden) return
  const current = ++request
  let sessions = []
  let running = null
  let message = '아직 세션이 없습니다.'
  try {
    ({ sessions, tabs: running } = await millerCode.listSessions())
  } catch (err) {
    console.error(err)
    message = '세션 목록을 읽지 못했습니다.'
  }
  if (current !== request) return // 더 최근 요청이 있음
  if (running) {
    for (const [id, t] of tabs) {
      t.session = running[id]?.session ?? null
      t.sessionTitle = running[id]?.title ?? null
      showTitle(t)
    }
  }
  const opened = sessions.find((s) => s.id === boardSession)
  if (opened) $('board-title').textContent = $('board-title').title = opened.title
  $('session-message').textContent = message
  $('session-message').hidden = sessions.length > 0

  // 바뀐 게 없으면 DOM을 건드리지 않아 포커스와 스크롤을 유지한다.
  const key = JSON.stringify(sessions)
  if ($('sessions').dataset.key === key && $('sessions').childElementCount === sessions.length) return
  $('sessions').dataset.key = key
  const focused = document.activeElement?.dataset.session
  $('sessions').replaceChildren(...sessions.map((session) => {
    const button = el('button', 'session')
    button.dataset.session = session.id
    const info = el('span', 'session-info')
    info.append(el('time', '', timeFormat.format(session.updatedAt)))
    if (session.decisions) info.append(el('span', 'badge decision', `결정 필요 ${session.decisions}`))
    if (session.unread) info.append(el('span', 'badge done', `완료 ${session.unread}`))
    button.classList.toggle('decision', session.decisions > 0)
    button.classList.toggle('done', session.unread > 0)
    button.append(el('span', 'session-title', session.title), info)
    button.onclick = () => showBoard(session)
    const item = el('li')
    item.append(button)
    if (session.id === focused) queueMicrotask(() => button.focus())
    return item
  }))
}
setInterval(refreshSessions, 5000)

// ── 사이드바: 칸반보드 ─────────────────────────────────────

const STATUSES = { needs_decision: '결정 필요', waiting: '대기', working: '작업 중', done: '완료' }
let cards = [] // 배열 순서가 곧 표시 순서
let boardSession = null

async function showBoard(session) {
  boardSession = session.id
  cards = []
  $('board-title').textContent = session.title
  $('board-title').title = session.title
  $('session-view').hidden = true
  $('board-view').hidden = false
  // 이 세션이 열려 있는 탭이 있으면 그 탭으로 바꾸고, 바로 입력할 수 있게 터미널에 포커스를 둔다.
  const open = [...tabs].filter(([, t]) => t.session === session.id).map(([id]) => id)
  if (open.length) {
    const id = open.includes(activeId) ? activeId : open[0]
    if (tabs.get(id).area === 'float' && !floatOpen()) openFloat()
    activate(id)
  }
  else $('back').focus()
  await loadBoard()
  renderBoard()
}

// Claude가 카드를 바꾸면 화면도 따라간다.
async function loadBoard() {
  const session = boardSession
  if (!session || $('board-view').hidden) return
  const loaded = await millerCode.loadBoard(session)
  // 끄는 중에 다시 그리면 드래그가 끊긴다. 놓을 때 다시 읽는다.
  if (session !== boardSession || dragged || JSON.stringify(loaded) === JSON.stringify(cards)) return
  const focused = document.activeElement?.dataset.card
  cards = loaded
  renderBoard()
  if (focused) focusCard(focused)
  if ($('detail').open) renderDetail()
}
let boardsTimer
millerCode.onBoardsChanged(() => {
  loadBoard()
  clearTimeout(boardsTimer) // 한 번 바뀔 때 알림이 여러 번 온다
  boardsTimer = setTimeout(refreshSessions, 200)
})

function renderBoard() {
  $('board').replaceChildren(...Object.entries(STATUSES).map(([status, label]) => {
    const own = cards.filter((c) => c.status === status)
    const column = el('section', 'column')
    column.dataset.status = status
    const heading = el('h3', '', label)
    heading.append(el('span', 'count', String(own.length)))
    const list = el('div', 'cards')
    list.append(...own.map(renderCard))
    column.append(heading, list)
    column.ondragover = (e) => dragOver(e, list)
    column.ondrop = (e) => drop(e, status)
    return column
  }))
}

const cardNumber = (card) => `#${card.id.slice(1)}`

function renderCard(card) {
  const node = el('button', 'card')
  node.append(el('span', 'card-number', cardNumber(card)), card.title)
  const steps = card.steps ?? []
  const note = card.status === 'needs_decision' ? card.question : steps.length && `${steps.filter((s) => s.done).length}/${steps.length}`
  if (note) node.append(el('small', '', note))
  node.dataset.card = card.id
  if (card.status === 'done' && !card.read) node.classList.add('unread')
  node.draggable = true
  node.onclick = () => showDetail(card.id)
  node.ondragstart = (e) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', card.title)
    // 드래그 이미지가 만들어진 다음에 원본을 흐리게 한다.
    requestAnimationFrame(() => node.classList.add('dragging'))
    dragged = node
  }
  node.ondragend = () => { dragged = null; renderBoard(); loadBoard() } // 취소하면 원래 자리로 돌아간다
  return node
}

const focusCard = (id) => document.querySelector(`[data-card="${id}"]`)?.focus()

// ── 상세 창에서 답하기 ────────────────────────────────────────

// 다시 그려도 쓰던 글과 고른 것이 남도록 질문마다 폼을 한 번만 만든다.
const answerForms = new Map()

function answerForm(card) {
  if (card.status !== 'needs_decision' || !card.question) return []
  const key = `${boardSession}/${card.id}/${card.question}`
  if (!answerForms.has(key)) {
    const session = boardSession
    const questions = card.questions ?? [{ question: card.question, options: card.options ?? [] }]
    answerForms.set(key, createAnswerForm(questions, async (picks, texts) => {
      await sendAnswer(session, cardNumber(card), questions, picks, texts)
      await sleep(5000) // 카드가 옮겨질 때까지 두 번 보내지 않게 한다
      answerForms.delete(key)
      if ($('detail').open) renderDetail()
    }))
  }
  return [answerForms.get(key)]
}

function createAnswerForm(questions, onSend) {
  const picks = questions.map(() => [])
  const texts = questions.map(() => '')
  const instant = questions.length === 1 && !questions[0].multi // 하나만 고르면 끝나는 질문은 누르는 즉시 보낸다
  const complete = () => questions.every((_, i) => picks[i].length || texts[i].trim())
  const form = el('div', 'answer')
  const send = el('button', 'primary', '답 보내기')
  const error = el('p', 'error')
  error.setAttribute('role', 'alert')
  const update = (sending = false) => {
    for (const control of form.querySelectorAll('button, textarea')) control.disabled = sending
    for (const button of form.querySelectorAll('.options button')) button.setAttribute('aria-pressed', picks[button.dataset.question].includes(Number(button.dataset.option)))
    form.querySelectorAll('textarea').forEach((area, i) => { if (area.value !== texts[i]) area.value = texts[i] })
    send.disabled = sending || !complete()
  }
  const submit = async () => {
    error.textContent = ''
    update(true)
    try {
      await onSend(picks, texts)
    } catch (err) {
      error.textContent = err.message
      update()
    }
  }

  questions.forEach((q, i) => {
    const options = el('div', 'options')
    options.setAttribute('role', 'group')
    options.setAttribute('aria-label', q.question)
    options.append(...q.options.map((label, n) => {
      const button = el('button', '', label)
      Object.assign(button.dataset, { question: i, option: n })
      button.onclick = () => {
        if (!q.multi) { picks[i] = [n]; texts[i] = '' }
        else picks[i] = picks[i].includes(n) ? picks[i].filter((x) => x !== n) : [...picks[i], n].sort()
        if (instant) submit()
        else update()
      }
      return button
    }))
    const area = el('textarea')
    area.rows = 2
    area.placeholder = '직접 입력'
    area.setAttribute('aria-label', `${q.question} 직접 입력`)
    area.oninput = () => {
      texts[i] = area.value
      if (!q.multi && area.value.trim()) picks[i] = []
      update()
    }
    area.onkeydown = (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return // 한글 조합을 끝내는 Enter로는 보내지 않는다
      e.preventDefault()
      if (complete()) submit()
    }
    if (questions.length > 1) form.append(el('p', '', q.question))
    form.append(options, area)
  })
  send.onclick = submit
  form.append(send, error)
  update()
  return form
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// Claude 화면에 선택창이 떠 있으면 사람이 누르듯 번호를 누르고, 없으면 답을 메시지로 보낸다.
// ponytail: Claude Code 2.1.353의 선택창 모양을 읽는다. 모양이 바뀌면 엉뚱한 답을 넣는 대신 오류를 보여 준다.
async function sendAnswer(session, number, questions, picks, typed) {
  const [id, tab] = [...tabs].find(([, t]) => t.session === session) ?? []
  if (!tab) throw new Error('이 대화가 탭에 열려 있지 않아 답을 보낼 수 없습니다.')
  // 제어 문자가 키 입력으로 해석되지 않게 지운다.
  const texts = typed.map((t) => t.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim())
  const paste = (text) => press(`\x1b[200~${text}\x1b[201~`) // 붙여넣기로 보내야 줄바꿈이 전송으로 처리되지 않는다
  const press = async (keys) => { millerCode.write(id, keys); await sleep(150) }
  const rows = () => {
    const { active } = tab.term.buffer
    return Array.from({ length: tab.term.rows }, (_, i) => active.getLine(active.baseY + i)?.translateToString(true).trim() ?? '').filter(Boolean)
  }
  const option = (label, n) => rows().find((r) => r.replace(/^❯\s*/, '').replace(/\[.\]\s+/, '').startsWith(`${n + 1}. ${label.slice(0, 10)}`))
  const checked = (label, n) => /^(❯\s*)?\d+\. \[[^\s\]]\]/.test(option(label, n) ?? '')
  const asking = (q) => rows().some((r) => r.startsWith(q.question.split('\n')[0].slice(0, 10))) && q.options.every(option)
  const until = async (check) => {
    for (let i = 0; i < 30; i++) {
      if (check()) return
      await sleep(100)
    }
    throw new Error('선택창에 답을 넣지 못했습니다. 터미널에서 직접 답해 주세요.')
  }

  const dialog = rows().slice(-3).some((r) => /esc to cancel/i.test(r)) || questions.some((q) => q.options.some((o, n) => option(o, n)?.startsWith('❯')))
  if (!dialog) {
    const chosen = questions.map((q, i) => [...picks[i].map((n) => q.options[n]), texts[i]].filter(Boolean).join(', '))
    // 훅이 이 번호로 어느 카드의 답인지 안다.
    await paste(`${number} 결정: ${questions.length > 1 ? questions.map((q, i) => `\n${q.question} ${chosen[i]}`).join('') : chosen[0]}`)
    return press('\r')
  }
  for (const [i, q] of questions.entries()) {
    await until(() => asking(q))
    const other = q.options.length // 선택지 바로 다음 번호가 직접 입력하는 칸이다
    if (!q.multi) {
      await press(String((texts[i] ? other : picks[i][0]) + 1))
      if (texts[i]) {
        await until(() => option('', other)?.startsWith('❯'))
        await paste(texts[i])
        await press('\r')
      }
      continue
    }
    for (const [n, label] of q.options.entries()) {
      if (checked(label, n) !== picks[i].includes(n)) await press(String(n + 1))
    }
    if (checked('', other) !== !!texts[i]) await press(String(other + 1))
    if (texts[i]) await paste(texts[i])
    const ready = () => rows().some((r) => /^❯\s*(Submit|Next)$/.test(r))
    for (let n = 0; n < q.options.length + 2 && !ready(); n++) await press('\x1b[B')
    await until(ready)
    await press('\r')
  }
  if (questions.length > 1) {
    await until(() => option('Submit answers', 0))
    await press('1')
  }
}

let dragged = null
function dragOver(e, list) {
  if (!dragged) return
  e.preventDefault()
  const next = [...list.children].find((c) => {
    const { top, height } = c.getBoundingClientRect()
    return c !== dragged && e.clientY < top + height / 2
  }) ?? null
  if (dragged.parentElement !== list || dragged.nextElementSibling !== next) list.insertBefore(dragged, next)
}

function drop(e, status) {
  if (!dragged) return
  e.preventDefault()
  moveCard(dragged.dataset.card, status, dragged.nextElementSibling?.dataset.card)
}

function moveCard(id, status, beforeId) {
  const [card] = cards.splice(cards.findIndex((c) => c.id === id), 1)
  if (card.status !== status) card.read = status === 'done'
  card.status = status
  cards.splice(beforeId ? cards.findIndex((c) => c.id === beforeId) : cards.length, 0, card)
  millerCode.moveCard(boardSession, id, status, beforeId).catch(console.error).then(loadBoard)
}

let detailCard = null
function showDetail(id) {
  detailCard = id
  renderDetail()
  $('detail').showModal()
}

function renderDetail() {
  const card = cards.find((c) => c.id === detailCard)
  if (!card) return $('detail').close()
  $('detail-title').replaceChildren(el('span', 'card-number', cardNumber(card)), card.title)
  $('detail-status').value = card.status
  $('mark-read').hidden = card.status !== 'done' || !!card.read
  const section = (title, ...nodes) => [el('h2', '', title), ...nodes]
  const list = (className, items) => {
    const ul = el('ul', className)
    ul.append(...items)
    return ul
  }
  const focused = document.activeElement
  $('detail-body').replaceChildren(
    ...(card.body ? section('요청 내용', el('p', 'request', card.body)) : []),
    ...(card.question ? section('결정할 것', ...(card.status === 'needs_decision' && card.questions?.length > 1 ? [] : [el('p', '', card.question)]), ...(card.status === 'needs_decision' ? answerForm(card) : [list('', (card.options ?? []).map((o) => el('li', '', o)))])) : []),
    ...(card.answer ? section('결정한 내용', el('p', '', card.answer)) : []),
    ...(card.result ? section('결과', el('p', '', card.result)) : []),
    ...(card.steps?.length ? section('할 일', list('steps', card.steps.map((s) => el('li', s.done ? 'done' : '', s.text)))) : []),
  )
  if (focused?.matches('.answer *')) focused.focus() // 답을 쓰는 중에 다시 그려도 이어서 쓸 수 있게 한다
}
$('detail-status').onchange = (e) => { moveCard(detailCard, e.target.value); renderBoard() }
$('detail').onclose = () => focusCard(detailCard)

// ── 연결 ───────────────────────────────────────────────────

$('detail-status').append(...Object.entries(STATUSES).map(([status, label]) => new Option(label, status)))
$('detail-close').onclick = () => $('detail').close()
$('mark-read').onclick = async () => {
  await millerCode.markRead(boardSession, detailCard)
  await loadBoard()
  $('detail').close()
}
$('detail').onclick = (e) => { if (e.target === $('detail')) $('detail').close() } // 바깥 클릭
$('welcome-open').onclick = () => openFolder()
for (const [button, open] of [['new-terminal', () => newTab()], ['new-claude', newClaude], ['new-text', () => newText()]]) {
  $(button).onclick = () => { $('new-menu').hidePopover(); open() }
}
$('rename-tab').onclick = () => { $('tab-menu').hidePopover(); renameTab(menuTabId) }
$('open-settings').onclick = openSettings
$('settings-cancel').onclick = () => $('settings').close()
$('toggle-sidebar').onclick = toggleSidebar
$('back').onclick = showSessions
millerCode.onCommand((name) => {
  if (document.querySelector('dialog[open]')) return
  if (name === 'open-folder') openFolder()
  else if (name === 'settings') openSettings()
  else if ($('workspace').hidden) return
  else if (name === 'new-tab') {
    if (tabs.get(activeId)?.area === 'float') newTab({ area: 'float' })
    else newClaude()
  }
  else if (name === 'save') saveText()
  else if (name === 'close-tab') confirmClose(activeId)
})
millerCode.onCodeChanged(() => {
  $('apply-update').disabled = false
  $('apply-update').title = '실행 중인 작업은 중단됩니다'
  $('open-help').classList.add('update')
  $('open-help').title = '도움말 (새 버전 있음)'
})
$('apply-update').onclick = () => millerCode.relaunch()
if (location.hash === '#reopen' && recentFolders().length) addEventListener('load', () => openFolder(recentFolders()[0]))
