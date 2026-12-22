const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, shell } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const pty = require('node-pty')
const { STATUSES, readCards, changeCards, terminalFile } = require('../plugin/board')
const { readDocument, documentPath, saveDocument } = require('./documents')
const { createEntry, duplicateEntry, entryPath, listDirs, readText, renameEntry } = require('./files')
const git = require('./git')
const { readNames, writeName, titleOf } = require('./names')
const { listSessions, findSession, liveSessions } = require('./sessions')
const { saveTabs, loadTabs } = require('./tabs')

// 예전 이름(Miller) 때 쓰던 데이터 폴더가 있으면 새 이름 폴더로 옮겨 최근 폴더·탭·카드를 잇는다.
const oldData = path.join(app.getPath('appData'), 'miller')
const userData = app.getPath('userData') // Electron이 시작하며 빈 폴더로 미리 만들어 둔다
if (!app.commandLine.hasSwitch('user-data-dir') && fs.existsSync(oldData) && !fs.readdirSync(userData).length) {
  fs.rmdirSync(userData)
  fs.renameSync(oldData, userData)
}

const REOPEN = '--reopen' // 새 버전으로 다시 켤 때 마지막 폴더를 바로 연다

let win = null
let quitting = false
let folder = null
let nextId = 1
const terminals = new Map()

const send = (channel, ...args) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

function killAll() {
  for (const term of terminals.values()) term.kill()
}

function createWindow() {
  folder = null
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 560,
    backgroundColor: '#16181b',
    // 제목 표시줄 자리까지 화면을 쓰고, 창 버튼 위치는 CSS의 env(titlebar-area-*)로 받는다.
    titleBarStyle: 'hidden',
    titleBarOverlay: { height: 42, color: '#1e2125', symbolColor: '#9ba2ab' },
    trafficLightPosition: { x: 14, y: 16 },
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('closed', () => { killAll(); win = null })
  win.loadFile(path.join(__dirname, 'index.html'), { hash: process.argv.includes(REOPEN) ? 'reopen' : '' })
}

ipcMain.handle('folder:open', async (_e, recent) => {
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

// 사이드바와 탭 이름이 어긋나지 않도록 한 번에 함께 돌려준다.
ipcMain.handle('sessions:list', async () => {
  const names = readNames(namesFile())
  const tabs = await Promise.all([...currentSessions()].map(async ([id, session]) =>
    [id, { session: session.id, title: titleOf(names, session.id, await findSession(session)) }]))
  const sessions = (folder ? await listSessions(folder, names) : []).map((session) => {
    const cards = readCards(boardsDir(), session.id)
    return { ...session,
      decisions: cards.filter((c) => c.status === 'needs_decision').length,
      unread: cards.filter((c) => c.status === 'done' && !c.read).length }
  })
  // 확인할 것이 있는 세션을 위로 올린다. 결정 필요 → 안 읽은 완료 → 나머지, 같은 무리 안에서는 최신순 그대로.
  const rank = (s) => (s.decisions ? 0 : s.unread ? 1 : 2)
  sessions.sort((a, b) => rank(a) - rank(b))
  return { sessions, tabs: Object.fromEntries(tabs) }
})

// 탭에서 Claude가 돌고 있으면 세션 이름을 바꾸고 true를 돌려준다.
ipcMain.handle('sessions:rename', async (_e, terminalId, name) => {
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
const terminalName = (id) => `${process.pid}-${id}`

ipcMain.handle('board:load', (_e, session) => readCards(boardsDir(), session))
ipcMain.handle('board:move', (_e, session, id, status, beforeId) => {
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

ipcMain.handle('board:read', (_e, session, id) => changeCards(boardsDir(), session, (cards) => {
  const card = cards.find((c) => c.id === id)
  if (card?.status === 'done') card.read = true
}))

ipcMain.handle('files:list', (_e, dirs) => (folder ? listDirs(folder, dirs) : {}))
ipcMain.handle('files:read', (_e, file) => readText(folder, file).then((value) => ({ value, file: entryPath(folder, file) }), (err) => ({ error: err.code ? '파일을 읽지 못했습니다' : err.message })))

ipcMain.handle('files:create', (_e, dir, name, isFolder) => createEntry(folder, dir, name, isFolder).then(() => ({}), (err) => ({ error: err.message })))
ipcMain.handle('files:rename', (_e, file, name) => renameEntry(folder, file, name).catch((err) => ({ error: err.message })))
ipcMain.handle('files:duplicate', (_e, file) => duplicateEntry(folder, file).catch((err) => ({ error: err.message })))
ipcMain.handle('files:copy-path', (_e, file) => clipboard.writeText(entryPath(folder, file)))
ipcMain.handle('files:reveal', (_e, file) => shell.showItemInFolder(entryPath(folder, file)))
ipcMain.handle('files:trash', async (_e, file) => {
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
ipcMain.handle('folder:pick', async (_e, defaultPath) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { defaultPath, properties: ['openDirectory', 'createDirectory'] })
  return canceled ? null : filePaths[0]
})
ipcMain.handle('document:read', (_e, file) => readDocument(file).catch(() => null))
ipcMain.handle('document:save', async (_e, { dir, name, ...options }) => {
  try {
    return await saveDocument({ ...options, file: options.file ?? documentPath(dir, name) })
  } catch (err) {
    if (err.code) console.error(err)
    return { error: err.code ? '이 위치에 저장하지 못했습니다' : err.message }
  }
})

// ── Git ──
ipcMain.handle('git', async (_e, action, ...args) => {
  if (!folder) throw new Error('작업 폴더가 없습니다')
  if (!Object.hasOwn(git.actions, action)) throw new Error('알 수 없는 Git 작업입니다')
  try {
    return { value: await git.actions[action](folder, ...args) }
  } catch (err) {
    return { error: err.message }
  }
})

ipcMain.handle('terminal:create', (_e, { command, resume, cwd }) => {
  if (!folder) throw new Error('작업 폴더가 없습니다')
  // 실행 명령을 다른 도구로 바꿨다면 모르는 옵션이 되므로 claude일 때만 붙인다.
  if (command && /claude/i.test(command)) command += ` --plugin-dir '${pluginDir.replaceAll("'", "'\\''")}'`
  if (resume) {
    if (!/^[\w-]+$/.test(resume)) throw new Error('잘못된 세션 ID입니다')
    command = `${command} --resume ${resume}`
  }
  const windows = process.platform === 'win32'
  const shell = windows ? 'powershell.exe' : process.env.SHELL || os.userInfo().shell || '/bin/sh'
  const id = nextId++
  // Finder에서 실행하면 PATH와 LANG이 비어 있으므로 로그인 셸로 띄우고 UTF-8을 보장한다.
  const term = pty.spawn(shell, shellArgs(windows, shell, command), {
    name: 'xterm-256color',
    cwd: cwd && fs.existsSync(cwd) ? cwd : folder,
    env: { ...process.env, LANG: process.env.LANG || 'en_US.UTF-8', COLORTERM: 'truecolor',
      // 플러그인이 쓴다. node가 따로 없어도 되도록 Electron을 node로 실행한다.
      MILLER_CODE_NODE: process.execPath, MILLER_CODE_BOARDS: boardsDir(), MILLER_CODE_TERMINAL: terminalName(id) },
  })
  terminals.set(id, term)
  if (resume) resuming.set(id, { session: { id: resume, cwd: cwd ?? folder }, until: Date.now() + 20000 })
  term.onData((data) => send('terminal:data', id, data))
  term.onExit(() => {
    terminals.delete(id)
    resuming.delete(id)
    fs.rmSync(terminalFile(boardsDir(), terminalName(id)), { force: true })
    send('terminal:exit', id)
  })
  return id
})
ipcMain.on('terminal:write', (_e, id, data) => terminals.get(id)?.write(data))
ipcMain.on('terminal:resize', (_e, id, cols, rows) => terminals.get(id)?.resize(cols, rows))
ipcMain.on('terminal:kill', (_e, id) => terminals.get(id)?.kill())

const tabsDir = () => path.join(app.getPath('userData'), 'tabs')
ipcMain.handle('tabs:load', (_e, target) => loadTabs(tabsDir(), target))
ipcMain.on('tabs:save', (e, states) => {
  try {
    const current = currentSessions()
    for (const [target, { tabs, ...state }] of Object.entries(states)) {
      saveTabs(tabsDir(), target, { ...state, tabs: tabs.map(({ id, ...tab }) => ({ ...tab, session: current.get(id) })) })
    }
  } catch (err) {
    console.error(err)
  }
  e.returnValue = null // 창을 닫을 때는 sendSync로 저장이 끝나길 기다린다
})

let lastCpu = { idle: 0, total: 0 }
ipcMain.handle('system:usage', () => {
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
      command('작업 폴더 열기…', 'CmdOrCtrl+O', 'open-folder'),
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

app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark'
  app.dock?.setIcon(path.join(__dirname, '../assets/icon.png')) // 패키징 전에는 Electron 기본 아이콘이 Dock에 나온다
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu))
  fs.mkdirSync(boardsDir(), { recursive: true })
  fs.watch(boardsDir(), () => send('boards:changed'))
  createWindow()
  for (const dir of [__dirname, pluginDir]) {
    fs.watch(dir, { recursive: true }, (_e, file) => { if (/\.(js|css|html|json)$/.test(file ?? '')) send('code:changed') })
  }
})
// 앱이 정리되는 도중에 터미널 종료 알림이 오면 node-pty가 프로세스를 abort시킨다(저장 중인 설정도 잃는다).
// 모든 터미널이 끝난 걸 확인한 다음 종료한다.
app.on('will-quit', async (e) => {
  if (!terminals.size) return
  e.preventDefault()
  killAll()
  const started = Date.now()
  while (terminals.size) {
    await new Promise((done) => setTimeout(done, 20))
    if (process.platform !== 'win32' && Date.now() - started > 1500) { // 종료 신호를 무시하는 프로세스
      for (const term of terminals.values()) term.kill('SIGKILL')
    }
  }
  app.quit()
})
app.on('before-quit', () => { quitting = true })
app.on('window-all-closed', () => app.quit())
ipcMain.on('app:relaunch', () => {
  app.relaunch({ args: [...process.argv.slice(1).filter((arg) => arg !== REOPEN), REOPEN] })
  app.quit()
})
