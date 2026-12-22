const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, shell } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { STATUSES, readCards, changeCards, terminalFile } = require('../plugin/board')
const { epicsDir, docPath, readEpics, changeEpics } = require('../plugin/epics')
const { readDocument, documentPath, saveDocument } = require('./documents')
const { checkName, createEntry, duplicateEntry, entryPath, listDirs, readText, renameEntry } = require('./files')
const git = require('./git')
const { readNames, writeName, titleOf } = require('./names')
const { startHost } = require('./pty-client')
const { PORT, startRemote } = require('./remote')
const { listSessions, findSession, liveSessions } = require('./sessions')
const { saveTabs, loadTabs } = require('./tabs')

// 예전 이름(Miller) 때 쓰던 데이터 폴더가 있으면 새 이름 폴더로 옮겨 최근 폴더·탭·카드를 잇는다.
const oldData = path.join(app.getPath('appData'), 'miller')
const userData = app.getPath('userData') // Electron이 시작하며 빈 폴더로 미리 만들어 둔다
if (!app.commandLine.hasSwitch('user-data-dir') && fs.existsSync(oldData) && !fs.readdirSync(userData).length) {
  fs.rmdirSync(userData)
  fs.renameSync(oldData, userData)
}


let win = null
let quitting = false
let folder = null
let nextId = Date.now() // 앱을 다시 켜도 살아 있는 터미널의 번호와 겹치지 않게 한다
const terminals = new Map() // 터미널 id -> { pid, meta }. 터미널 자체는 호스트(pty-host.js)가 들고 있다

const send = (channel, ...args) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

// IPC 처리 함수를 모아 두어 원격 서버도 같은 함수를 부른다.
const handlers = new Map()
const handle = (channel, fn) => {
  handlers.set(channel, fn)
  ipcMain.handle(channel, fn)
}

// ── 터미널 호스트 ──
// 터미널을 앱 밖의 호스트 프로세스가 들고 있어, 업데이트로 앱을 다시 켜도 안에서 돌던 Claude가 이어서 돈다.
let host = null // 호스트 연결(Promise)
let keepTerminals = false // 업데이트로 다시 켤 때만 참. 그냥 끌 때는 예전처럼 터미널을 모두 닫는다
const hostSocket = () => path.join(os.tmpdir(), `miller-code-${require('node:crypto').createHash('sha256').update(app.getPath('userData')).digest('hex').slice(0, 12)}.sock`)

function terminalExited(id) {
  terminals.delete(id)
  resuming.delete(id)
  fs.rmSync(terminalFile(boardsDir(), terminalName(id)), { force: true })
  pushTerminal(id, { event: 'exit' })
  send('terminal:exit', id)
}

function ensureHost() {
  host ??= startHost(hostSocket(), path.join(app.getPath('userData'), 'pty-host.log'), {
    onMessage: (message) => {
      if (message.type === 'data') {
        send('terminal:data', message.id, message.data)
        pushTerminal(message.id, { event: 'output', data: message.data })
      } else if (message.type === 'exit') terminalExited(message.id)
    },
    onClose: () => {
      host = null
      for (const id of [...terminals.keys()]) terminalExited(id)
    },
  }).then(async (connection) => {
    for (const t of await connection.call('list')) terminals.set(t.id, { pid: t.pid, meta: t.meta })
    return connection
  }).catch((err) => {
    host = null
    throw err
  })
  return host
}
const hostSend = (type, payload) => host?.then((connection) => connection.send(type, payload)).catch(() => {})

function killAll(signal) {
  for (const id of terminals.keys()) hostSend('kill', { id, signal })
}

// ── 테마 ──
// 설정의 테마(system/dark/light)를 nativeTheme으로 정하면 화면의 CSS(prefers-color-scheme)가 따른다.
// 창이 뜨기 전에 맞는 색으로 시작하도록 main이 따로 적어 둔다.
const THEMES = ['system', 'dark', 'light']
const themeFile = () => path.join(app.getPath('userData'), 'theme')
const windowColors = () => (nativeTheme.shouldUseDarkColors
  ? { background: '#16181b', overlay: { color: '#1e2125', symbolColor: '#9ba2ab' } }
  : { background: '#ffffff', overlay: { color: '#f4f5f7', symbolColor: '#626a73' } })
nativeTheme.on('updated', () => {
  if (!win || win.isDestroyed()) return
  win.setBackgroundColor(windowColors().background)
  if (process.platform !== 'darwin') win.setTitleBarOverlay(windowColors().overlay)
})
handle('theme:set', (_e, theme) => {
  if (!THEMES.includes(theme)) throw new Error('알 수 없는 테마입니다')
  nativeTheme.themeSource = theme
  fs.writeFileSync(themeFile(), theme)
})

function createWindow() {
  folder = null
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 560,
    backgroundColor: windowColors().background,
    // 제목 표시줄 자리까지 화면을 쓰고, 창 버튼 위치는 CSS의 env(titlebar-area-*)로 받는다.
    titleBarStyle: 'hidden',
    titleBarOverlay: { height: 36, ...windowColors().overlay },
    trafficLightPosition: { x: 12, y: 11 },
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('closed', () => { if (!keepTerminals) killAll(); win = null })
  win.loadFile(path.join(__dirname, 'index.html'))
}

handle('folder:open', async (_e, recent) => {
  let target = recent
  if (!target) {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
    if (canceled) return null
    target = filePaths[0]
  }
  const resolved = await fs.promises.realpath(target)
  if (!(await fs.promises.stat(resolved)).isDirectory()) throw new Error('폴더가 아닙니다')
  folder = resolved
  return { path: folder, name: path.basename(folder) || folder }
})

const namesFile = () => path.join(app.getPath('userData'), 'session-names.json')
const resuming = new Map() // 터미널 id -> 이어 여는 중인 세션. Claude가 스스로 등록하기 전까지 쓴다.

// 터미널 id -> 그 안에서 지금 돌고 있는 Claude 세션 { id, cwd }
function currentSessions() {
  const live = liveSessions([...terminals.values()].map((term) => term.pid))
  const current = new Map()
  for (const [id, term] of terminals) {
    const starting = resuming.get(id)
    if (live.has(term.pid) || Date.now() > starting?.until) resuming.delete(id)
    const session = live.get(term.pid) ?? resuming.get(id)?.session
    if (session) current.set(id, session)
  }
  return current
}

// 확인할 카드 수: 결정 필요, 안 읽은 완료
// 세션 목록에는 Miller Code 탭에 열린 세션만 넣는다.
// 대화 파일은 첫 메시지 뒤에 생기므로, 아직 대화가 없는 세션은 제목 없이 따로 넣는다.
async function openSessions(dir, current, names) {
  if (!dir) return []
  const cwd = dir.normalize('NFC')
  const open = [...current.values()].filter((s) => s.cwd?.normalize('NFC') === cwd)
  const listed = (await listSessions(dir, names)).filter((s) => open.some((o) => o.id === s.id))
  for (const session of open) {
    if (!listed.some((s) => s.id === session.id)) listed.unshift({ id: session.id, title: titleOf(names, session.id, null) || '새 세션', updatedAt: Date.now() })
  }
  return listed
}

function countCards(session) {
  const cards = readCards(boardsDir(), session)
  const count = (f) => cards.filter(f).length
  return {
    waiting: count((c) => c.status === 'waiting'), working: count((c) => c.status === 'working'), done: count((c) => c.status === 'done'),
    decisions: count((c) => c.status === 'needs_decision'), unread: count((c) => c.status === 'done' && !c.read),
  }
}

// 작업 공간 목록의 배지. 공간마다 그 폴더 세션들의 카드 수를 더한다.
handle('spaces:counts', (_e, folders) => Promise.all(folders.map(async (dir) => {
  const total = { decisions: 0, unread: 0 }
  for (const session of await openSessions(dir, currentSessions(), {}).catch(() => [])) {
    const count = countCards(session.id)
    total.decisions += count.decisions
    total.unread += count.unread
  }
  return total
})))

// 사이드바와 탭 이름이 어긋나지 않도록 한 번에 함께 돌려준다. dir은 휴대폰이 다른 작업 공간을 볼 때만 넘어온다.
handle('sessions:list', async (_e, dir = folder) => {
  const names = readNames(namesFile())
  const current = currentSessions()
  const tabs = await Promise.all([...current].map(async ([id, session]) =>
    [id, { session: session.id, title: titleOf(names, session.id, await findSession(session)) }]))
  const sessions = (await openSessions(dir, current, names)).map((session) => ({ ...session, ...countCards(session.id) }))
  // 확인할 것이 있는 세션을 위로 올린다. 결정 필요 → 안 읽은 완료 → 나머지, 같은 무리 안에서는 최신순 그대로.
  const rank = (s) => (s.decisions ? 0 : s.unread ? 1 : 2)
  sessions.sort((a, b) => rank(a) - rank(b))
  const epics = dir ? readEpics(epicDir(dir)) : { epics: [], sessions: {} }
  return { folder: dir && path.basename(dir), sessions: sessions.map((s) => ({ ...s, epic: epics.sessions[s.id] ?? null })), tabs: Object.fromEntries(tabs), epics: epics.epics }
})

// ── 에픽 ──
const epicDir = (dir = folder) => epicsDir(path.join(app.getPath('userData'), 'epics'), dir)
const epicTitle = (data, title, except) => {
  const name = checkName(title).slice(0, 80)
  if (data.epics.some((e) => e.id !== except && e.title.toLowerCase() === name.toLowerCase())) throw new Error('같은 이름의 에픽이 있습니다')
  return name
}
// dir은 작업 폴더. 데스크톱은 지금 연 폴더를, 휴대폰은 작업 공간 목록에서 고른 폴더를 넘긴다.
const epicActions = {
  add: (dir, title) => changeEpics(epicDir(dir), (data) => {
    const epic = { id: crypto.randomUUID().slice(0, 8), title: epicTitle(data, title) }
    fs.mkdirSync(epicDir(dir), { recursive: true })
    fs.writeFileSync(docPath(epicDir(dir), epic), `# ${epic.title}\n\n`, { flag: 'wx' })
    data.epics.push(epic)
    return epic
  }),
  rename: (dir, id, title) => changeEpics(epicDir(dir), (data) => {
    const epic = data.epics.find((e) => e.id === id)
    if (!epic) throw new Error('없는 에픽입니다')
    const name = epicTitle(data, title, id)
    fs.renameSync(docPath(epicDir(dir), epic), docPath(epicDir(dir), { title: name }))
    epic.title = name
  }),
  remove: (dir, id) => changeEpics(epicDir(dir), (data) => {
    const epic = data.epics.find((e) => e.id === id)
    if (!epic) return
    fs.rmSync(docPath(epicDir(dir), epic), { force: true })
    data.epics = data.epics.filter((e) => e !== epic)
    for (const [session, epicId] of Object.entries(data.sessions)) if (epicId === id) delete data.sessions[session]
  }),
  close: (dir, id, closed) => changeEpics(epicDir(dir), (data) => {
    const epic = data.epics.find((e) => e.id === id)
    if (!epic) throw new Error('없는 에픽입니다')
    if (closed) epic.closed = true
    else delete epic.closed
  }),
  assign: (dir, session, id) => changeEpics(epicDir(dir), (data) => {
    if (id && !data.epics.some((e) => e.id === id)) throw new Error('없는 에픽입니다')
    if (id) data.sessions[session] = id
    else delete data.sessions[session]
  }),
  doc: (dir, id) => {
    const epic = readEpics(epicDir(dir)).epics.find((e) => e.id === id)
    return epic && docPath(epicDir(dir), epic)
  },
}
const withFolder = (fn) => (_e, ...args) => {
  if (!folder) throw new Error('열린 작업 공간이 없습니다')
  return fn(folder, ...args)
}
for (const [name, fn] of Object.entries(epicActions)) handle(`epics:${name}`, withFolder(fn))

// 세션 목록에서 이름 바꾸기. 탭에 열려 있지 않아도 된다.
async function renameSession(dir, id, name) {
  if (!/^[\w-]+$/.test(id)) throw new Error('잘못된 세션 ID입니다')
  writeName(namesFile(), id, String(name).trim().slice(0, 80), (await findSession({ id, cwd: dir }))?.customTitle)
}
handle('sessions:rename-session', withFolder(renameSession))

// 탭에서 Claude가 돌고 있으면 세션 이름을 바꾸고 true를 돌려준다.
handle('sessions:rename', async (_e, terminalId, name) => {
  const session = currentSessions().get(terminalId)
  if (!session) return false
  writeName(namesFile(), session.id, String(name), (await findSession(session))?.customTitle)
  return true
})

// command가 있으면 셸에서 바로 실행하고, 끝나면 같은 탭에 셸을 남겨 오류나 결과를 볼 수 있게 한다.
// 대화형(-i)으로 띄워야 .zshrc의 PATH와 alias를 쓸 수 있다.
function shellArgs(windows, shell, command) {
  if (windows) return command ? ['-NoExit', '-Command', command] : []
  return command ? ['-lic', `${command}\nexec '${shell}' -l`] : ['-l']
}

// ── 칸반보드 ──
// Claude를 켤 때 붙이는 플러그인이 카드를 만들고 옮긴다. 작업 폴더와 전역 Claude 설정은 건드리지 않는다.
const pluginDir = path.join(__dirname, '../plugin')
const boardsDir = () => path.join(app.getPath('userData'), 'boards')
const terminalName = (id) => String(id)

handle('board:load', (_e, session) => readCards(boardsDir(), session))
handle('board:move', (_e, session, id, status, beforeId) => {
  if (!Object.hasOwn(STATUSES, status)) throw new Error('알 수 없는 상태입니다')
  changeCards(boardsDir(), session, (cards) => {
    const from = cards.findIndex((c) => c.id === id)
    if (from < 0) return
    const [card] = cards.splice(from, 1)
    if (card.status !== status) card.read = status === 'done' // 사용자가 직접 완료로 옮긴 카드는 이미 아는 것이다
    card.status = status
    card.parked = status === 'waiting' // 사용자가 미뤄 둔 카드는 Claude에게 끝내라고 재촉하지 않는다
    const before = cards.findIndex((c) => c.id === beforeId)
    cards.splice(before < 0 ? cards.length : before, 0, card)
  })
})

handle('board:read', (_e, session, id) => changeCards(boardsDir(), session, (cards) => {
  const card = cards.find((c) => c.id === id)
  if (card?.status === 'done') card.read = true
}))

handle('files:list', (_e, dirs) => (folder ? listDirs(folder, dirs) : {}))
handle('files:read', (_e, file) => readText(folder, file).then((value) => ({ value, file: entryPath(folder, file) }), (err) => ({ error: err.code ? '파일을 읽지 못했습니다' : err.message })))

handle('files:create', (_e, dir, name, isFolder) => createEntry(folder, dir, name, isFolder).then(() => ({}), (err) => ({ error: err.message })))
handle('files:rename', (_e, file, name) => renameEntry(folder, file, name).catch((err) => ({ error: err.message })))
handle('files:duplicate', (_e, file) => duplicateEntry(folder, file).catch((err) => ({ error: err.message })))
handle('files:copy-path', (_e, file) => clipboard.writeText(entryPath(folder, file)))
handle('files:reveal', (_e, file) => shell.showItemInFolder(entryPath(folder, file)))
handle('files:trash', async (_e, file) => {
  try {
    const target = entryPath(folder, file)
    await shell.trashItem(target)
    return { target }
  } catch (err) {
    console.error(err)
    return { error: '삭제하지 못했습니다' }
  }
})

// ── 텍스트 탭 ──
handle('folder:pick', async (_e, defaultPath) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { defaultPath, properties: ['openDirectory', 'createDirectory'] })
  return canceled ? null : filePaths[0]
})
handle('document:read', (_e, file) => readDocument(file).catch(() => null))
handle('document:save', async (_e, { dir, name, ...options }) => {
  try {
    return await saveDocument({ ...options, file: options.file ?? documentPath(dir, name) })
  } catch (err) {
    if (err.code) console.error(err)
    return { error: err.code ? '이 위치에 저장하지 못했습니다' : err.message }
  }
})

// ── Git ──
async function runGit(dir, action, ...args) {
  if (!Object.hasOwn(git.actions, action)) throw new Error('알 수 없는 Git 작업입니다')
  try {
    return { value: await git.actions[action](dir, ...args) }
  } catch (err) {
    return { error: err.message }
  }
}
handle('git', withFolder(runGit))

handle('terminal:create', async (_e, { command, resume, cwd, epic, kind }) => {
  if (!folder) throw new Error('열린 작업 공간이 없습니다')
  if (resume && !await findSession({ id: resume, cwd: cwd ?? folder })) resume = undefined // 아직 대화가 없던 세션은 새로 시작한다
  // 실행 명령을 다른 도구로 바꿨다면 모르는 옵션이 되므로 claude일 때만 붙인다.
  if (command && /claude/i.test(command)) command += ` --plugin-dir '${pluginDir.replaceAll("'", "'\\''")}'`
  if (resume) {
    if (!/^[\w-]+$/.test(resume)) throw new Error('잘못된 세션 ID입니다')
    command = `${command} --resume ${resume}`
  }
  const windows = process.platform === 'win32'
  const shell = windows ? 'powershell.exe' : process.env.SHELL || os.userInfo().shell || '/bin/sh'
  let id = nextId++
  const meta = { space: folder, kind: typeof kind === 'string' ? kind : '터미널' } // 탭 저장 전에 앱이 꺼져도 다시 붙일 수 있게
  // Finder에서 실행하면 PATH와 LANG이 비어 있으므로 로그인 셸로 띄우고 UTF-8을 보장한다.
  const created = await (await ensureHost()).call('create', {
    id, meta, file: shell, args: shellArgs(windows, shell, command),
    cwd: cwd && fs.existsSync(cwd) ? cwd : folder,
    env: { ...process.env, LANG: process.env.LANG || 'en_US.UTF-8', COLORTERM: 'truecolor',
      // 플러그인이 쓴다. node가 따로 없어도 되도록 Electron을 node로 실행한다.
      MILLER_CODE_NODE: process.execPath, MILLER_CODE_BOARDS: boardsDir(), MILLER_CODE_TERMINAL: terminalName(id),
      MILLER_CODE_EPICS: epicDir(), MILLER_CODE_EPIC: /^[\w-]+$/.test(epic ?? '') ? epic : '' },
  })
  id = created.id // 처음 버전의 호스트는 번호를 스스로 정한다
  terminals.set(id, { pid: created.pid, meta })
  if (resume) resuming.set(id, { session: { id: resume, cwd: cwd ?? folder }, until: Date.now() + 20000 })
  return id
})
// 앱을 다시 켠 뒤 살아 있는 터미널에 다시 붙는다. 화면을 되살릴 최근 출력을 돌려주고, 끝난 터미널이면 null
handle('terminal:attach', async (_e, id) => {
  if (!terminals.has(id)) return null
  const replay = await (await ensureHost()).call('replay', { id })
  return typeof replay === 'string' ? { data: replay } : replay // 처음 버전의 호스트는 크기 없이 출력만 준다
})
ipcMain.on('terminal:write', (_e, id, data) => hostSend('write', { id, data }))
ipcMain.on('terminal:resize', (_e, id, cols, rows) => {
  hostSend('resize', { id, cols, rows })
  pushTerminal(id, { event: 'resize', cols, rows })
})
ipcMain.on('terminal:kill', (_e, id) => hostSend('kill', { id }))

const tabsDir = () => path.join(app.getPath('userData'), 'tabs')
handle('tabs:load', (_e, target) => loadTabs(tabsDir(), target, terminals, new Set([...currentSessions().values()].map((s) => s.id))))
ipcMain.on('tabs:save', (e, states) => {
  try {
    const current = currentSessions()
    for (const [target, { tabs, ...state }] of Object.entries(states)) {
      saveTabs(tabsDir(), target, { ...state, tabs: tabs.map(({ id, ...tab }) => ({ ...tab, session: current.get(id), terminal: terminals.has(id) ? id : undefined })) })
    }
  } catch (err) {
    console.error(err)
  }
  e.returnValue = null // 창을 닫을 때는 sendSync로 저장이 끝나길 기다린다
})

let lastCpu = { idle: 0, total: 0 }
handle('system:usage', () => {
  let idle = 0
  let total = 0
  for (const { times } of os.cpus()) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  const cpu = 1 - (idle - lastCpu.idle) / (total - lastCpu.total || 1)
  lastCpu = { idle, total }
  // macOS의 free에는 캐시가 빠져 있어 늘 꽉 찬 것처럼 보인다. 활성 상태 보기처럼 캐시는 사용량에서 뺀다.
  const memory = process.getSystemMemoryInfo()
  const free = memory.free + (memory.fileBacked ?? 0) + (memory.purgeable ?? 0)
  return { cpu, memoryUsed: (memory.total - free) * 1024, memoryTotal: memory.total * 1024 }
})

// 기본 메뉴의 ⌘W(창 닫기)와 ⌘R(새로고침)은 실행 중인 터미널을 모두 날리므로 직접 구성한다.
const command = (label, accelerator, name) => ({ label, accelerator, click: () => send('command', name) })
const menu = [
  ...(process.platform === 'darwin' ? [{
    label: app.name,
    submenu: [
      { role: 'about' },
      { type: 'separator' },
      command('설정…', 'Cmd+,', 'settings'),
      { type: 'separator' },
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ],
  }] : []),
  {
    label: '파일',
    submenu: [
      command('작업 공간 열기…', 'CmdOrCtrl+O', 'open-folder'),
      command('새 탭', 'CmdOrCtrl+T', 'new-tab'),
      command('저장', 'CmdOrCtrl+S', 'save'),
      command('탭 닫기', 'CmdOrCtrl+W', 'close-tab'),
    ],
  },
  { role: 'editMenu' },
  { label: '윈도우', submenu: [{ role: 'minimize' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
]

// 두 개가 함께 뜨면 나중 것은 잠긴 localStorage를 못 읽어 최근 폴더와 설정이 비어 보인다.
if (!app.requestSingleInstanceLock()) app.exit()
app.on('second-instance', () => {
  if (quitting) return app.relaunch() // 꺼지는 중에 다시 켰다면 마저 끈 다음 새로 켠다
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  app.focus({ steal: true })
})

app.whenReady().then(async () => {
  await ensureHost().catch((err) => console.error('터미널 호스트를 띄우지 못했습니다', err))
  nativeTheme.themeSource = THEMES.find((t) => t === (fs.existsSync(themeFile()) && fs.readFileSync(themeFile(), 'utf8').trim())) ?? 'system'
  app.dock?.setIcon(path.join(__dirname, '../assets/icon.png')) // 패키징 전에는 Electron 기본 아이콘이 Dock에 나온다
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu))
  fs.mkdirSync(boardsDir(), { recursive: true })
  fs.watch(boardsDir(), () => { send('boards:changed'); remote?.broadcast('changed') })
  createWindow()
  for (const dir of [__dirname, pluginDir]) {
    fs.watch(dir, { recursive: true }, (_e, file) => { if (/\.(js|css|html|json)$/.test(file ?? '')) send('code:changed') })
  }
})
// 그냥 끌 때는 터미널을 모두 닫고, 끝난 걸 확인한 다음 종료한다(터미널별 보드 파일도 이때 지운다).
// 업데이트로 다시 켤 때는 터미널을 호스트에 남겨 두고 바로 끝낸다.
app.on('will-quit', async (e) => {
  if (keepTerminals || !terminals.size) return
  e.preventDefault()
  killAll()
  const started = Date.now()
  while (terminals.size) {
    await new Promise((done) => setTimeout(done, 20))
    if (process.platform !== 'win32' && Date.now() - started > 1500) killAll('SIGKILL') // 종료 신호를 무시하는 프로세스
  }
  app.quit()
})
app.on('before-quit', () => { quitting = true; remote?.close() })

// ── 원격(휴대폰 웹앱) ──
// 원격에서 부를 수 있는 것만 연다. 답 보내기는 터미널 화면을 읽어야 해서 창(renderer)이 한다.
const REMOTE = { board: 'board:load', move: 'board:move', read: 'board:read' }
let remote = null
let rendererCalls = 0
const pendingCalls = new Map()
function callRenderer(method, args) {
  if (!win || win.isDestroyed()) return Promise.reject(new Error('Miller Code 창이 닫혀 있습니다'))
  const id = ++rendererCalls
  return new Promise((resolve, reject) => {
    pendingCalls.set(id, { resolve, reject })
    send('remote:call', id, method, args)
    setTimeout(() => { if (pendingCalls.delete(id)) reject(new Error('응답이 없습니다')) }, 60000)
  })
}
ipcMain.on('remote:reply', (_e, id, { result, error }) => {
  const pending = pendingCalls.get(id)
  if (!pending) return
  pendingCalls.delete(id)
  if (error) pending.reject(new Error(error))
  else pending.resolve(result)
})
// 휴대폰이 보고 있는 터미널. 기기 하나가 한 번에 하나를 본다.
const watching = new Map() // client -> 터미널 id
function pushTerminal(id, message) {
  for (const [client, watched] of watching) if (watched === id) client.push({ ...message, terminal: id })
}
const terminalOf = (session) => [...currentSessions()].find(([, s]) => s.id === session)?.[0]
const remoteTerminal = {
  // 지금까지의 화면을 주고, 그 뒤의 출력은 output 알림으로 보낸다(화면을 받기 전에 온 알림은 기기가 모아 두었다가 잇는다).
  watch: async (client, session) => {
    const id = terminalOf(session)
    watching.delete(client)
    if (id === undefined) return null
    watching.set(client, id)
    return { terminal: id, ...await callRenderer('snapshot', [id]) }
  },
  unwatch: (client) => { watching.delete(client) },
  input: (client, id, data) => {
    if (watching.get(client) !== id || typeof data !== 'string') throw new Error('보고 있는 터미널이 아닙니다')
    hostSend('write', { id, data })
  },
  // 데스크톱에 이 세션의 탭이 없으면 이어서 연다.
  open: (_client, session, space) => callRenderer('open', [session, space]),
}
// 휴대폰이 작업 공간에서 하는 일. 첫 인자로 받은 폴더가 작업 공간 목록에 있는지 창에 물어 확인한다.
// 데스크톱에서 버리기·브랜치 전환·파일 고치기는 휴대폰에서 열지 않는다.
const REMOTE_GIT = ['load', 'stage', 'unstage', 'commit', 'commitFiles', 'fetch', 'pull', 'push', 'sync']
const remoteSpace = {
  epic: (dir, action, ...args) => {
    if (!['add', 'rename', 'remove', 'close', 'assign'].includes(action)) throw new Error('알 수 없는 에픽 작업입니다')
    return epicActions[action](dir, ...args)
  },
  renameSession: renameSession,
  files: (dir, dirs) => listDirs(dir, Array.isArray(dirs) ? dirs : ['']),
  file: (dir, file) => readText(dir, file).catch((err) => { throw new Error(err.code ? '파일을 읽지 못했습니다' : err.message) }),
  git: (dir, action, ...args) => {
    if (!REMOTE_GIT.includes(action)) throw new Error('휴대폰에서 할 수 없는 Git 작업입니다')
    return runGit(dir, action, ...args)
  },
}
const CHANGING = ['epic', 'renameSession', 'git', 'newSession', 'closeSession', 'move', 'read']
async function remoteCall(method, params, client) {
  if (method === 'ping') return true
  if (Object.hasOwn(remoteTerminal, method)) return remoteTerminal[method](client, ...params)
  let result
  if (Object.hasOwn(remoteSpace, method)) result = await remoteSpace[method](await callRenderer('space', [params[0]]), ...params.slice(1))
  else if (['answer', 'spaces', 'state', 'newSession', 'closeSession'].includes(method)) result = await callRenderer(method, params) // 작업 공간 목록과 탭은 화면 쪽이 가진다
  else if (Object.hasOwn(REMOTE, method)) result = await handlers.get(REMOTE[method])(null, ...params)
  else throw new Error('알 수 없는 요청입니다')
  if (CHANGING.includes(method)) remote?.broadcast('changed') // 다른 기기와 화면도 다시 읽게 한다
  return result
}
handle('remote:set', async (_e, enabled) => {
  remote?.close()
  remote = null
  watching.clear()
  if (!enabled) return null
  try {
    remote = await startRemote(remoteCall, (client) => watching.delete(client))
    return { url: remote.url, served: remote.served, port: PORT }
  } catch (err) {
    return { error: err.message }
  }
})
app.on('window-all-closed', () => app.quit())
ipcMain.on('app:relaunch', () => {
  keepTerminals = true // 새 버전으로 다시 켜도 터미널은 호스트에서 계속 돈다
  app.relaunch()
  app.quit()
})
