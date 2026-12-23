const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { createCore } = require('./core')
const { PORT, startRemote } = require('./remote')

// 예전 이름(Miller) 때 쓰던 데이터 폴더가 있으면 새 이름 폴더로 옮겨 최근 폴더·탭·카드를 잇는다.
const oldData = path.join(app.getPath('appData'), 'miller')
const userData = app.getPath('userData') // Electron이 시작하며 빈 폴더로 미리 만들어 둔다
if (!app.commandLine.hasSwitch('user-data-dir') && fs.existsSync(oldData) && !fs.readdirSync(userData).length) {
  fs.rmdirSync(userData)
  fs.renameSync(oldData, userData)
}


let win = null
let quitting = false
let keepTerminals = false // 업데이트로 다시 켤 때만 참. 그냥 끌 때는 예전처럼 터미널을 모두 닫는다

const send = (channel, ...args) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

// 몸통(core.js)은 Electron 없이 돈다. 여기서는 창과 OS 기능(대화 상자, 클립보드, Finder)만 맡는다.
// 플러그인과 터미널 호스트는 node가 따로 없어도 되도록 Electron을 node로 실행한다.
const core = createCore({ dataDir: userData, nodePath: process.execPath })
const { handlers } = core
core.events.on('terminal:data', (id, data) => {
  send('terminal:data', id, data)
  pushTerminal(id, { event: 'output', data })
})
core.events.on('terminal:exit', (id) => {
  pushTerminal(id, { event: 'exit' })
  send('terminal:exit', id)
})
core.events.on('boards:changed', () => { send('boards:changed'); remote?.broadcast('changed') })

const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args))
for (const [channel, fn] of Object.entries(handlers)) {
  if (!['terminal:write', 'terminal:resize', 'terminal:kill', 'tabs:save'].includes(channel)) handle(channel, fn)
}
ipcMain.on('terminal:write', (_e, id, data) => handlers['terminal:write'](id, data))
ipcMain.on('terminal:resize', (_e, id, cols, rows) => {
  handlers['terminal:resize'](id, cols, rows)
  pushTerminal(id, { event: 'resize', cols, rows })
})
ipcMain.on('terminal:kill', (_e, id) => handlers['terminal:kill'](id))
ipcMain.on('tabs:save', (e, states) => {
  try {
    handlers['tabs:save'](states)
  } catch (err) {
    console.error(err)
  }
  e.returnValue = null // 창을 닫을 때는 sendSync로 저장이 끝나길 기다린다
})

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
handle('theme:set', (theme) => {
  if (!THEMES.includes(theme)) throw new Error('알 수 없는 테마입니다')
  nativeTheme.themeSource = theme
  fs.writeFileSync(themeFile(), theme)
})

function createWindow() {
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
  win.on('closed', () => { if (!keepTerminals) core.killAll(); win = null })
  win.loadFile(path.join(__dirname, 'index.html'))
}

handle('folder:open', async (recent) => {
  let target = recent
  if (!target) {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
    if (canceled) return null
    target = filePaths[0]
  }
  const resolved = await fs.promises.realpath(target)
  if (!(await fs.promises.stat(resolved)).isDirectory()) throw new Error('폴더가 아닙니다')
  return { path: resolved, name: path.basename(resolved) || resolved }
})

handle('files:copy-path', (dir, file) => clipboard.writeText(handlers['files:path'](dir, file)))
handle('files:reveal', (dir, file) => shell.showItemInFolder(handlers['files:path'](dir, file)))

// ── 텍스트 탭 ──
handle('folder:pick', async (defaultPath) => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { defaultPath, properties: ['openDirectory', 'createDirectory'] })
  return canceled ? null : filePaths[0]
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
  await core.ensureHost().catch((err) => console.error('터미널 호스트를 띄우지 못했습니다', err))
  nativeTheme.themeSource = THEMES.find((t) => t === (fs.existsSync(themeFile()) && fs.readFileSync(themeFile(), 'utf8').trim())) ?? 'system'
  app.dock?.setIcon(path.join(__dirname, '../assets/icon.png')) // 패키징 전에는 Electron 기본 아이콘이 Dock에 나온다
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu))
  core.watchBoards()
  createWindow()
  for (const dir of [__dirname, core.pluginDir]) {
    fs.watch(dir, { recursive: true }, (_e, file) => { if (/\.(js|css|html|json)$/.test(file ?? '')) send('code:changed') })
  }
})
// 그냥 끌 때는 터미널을 모두 닫고, 끝난 걸 확인한 다음 종료한다(터미널별 보드 파일도 이때 지운다).
// 업데이트로 다시 켤 때는 터미널을 호스트에 남겨 두고 바로 끝낸다.
app.on('will-quit', async (e) => {
  if (keepTerminals || !core.terminals.size) return
  e.preventDefault()
  await core.killAllAndWait()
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
const terminalOf = (session) => [...core.currentSessions()].find(([, s]) => s.id === session)?.[0]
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
    core.hostSend('write', { id, data })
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
    return core.epicActions[action](dir, ...args)
  },
  renameSession: core.renameSession,
  files: (dir, dirs) => handlers['files:list'](dir, dirs),
  file: async (dir, file) => {
    const { value, error } = await handlers['files:read'](dir, file)
    if (error) throw new Error(error)
    return value
  },
  git: (dir, action, ...args) => {
    if (!REMOTE_GIT.includes(action)) throw new Error('휴대폰에서 할 수 없는 Git 작업입니다')
    return core.runGit(dir, action, ...args)
  },
}
const CHANGING = ['epic', 'renameSession', 'git', 'newSession', 'closeSession', 'move', 'read']
async function remoteCall(method, params, client) {
  if (method === 'ping') return true
  if (Object.hasOwn(remoteTerminal, method)) return remoteTerminal[method](client, ...params)
  let result
  if (Object.hasOwn(remoteSpace, method)) result = await remoteSpace[method](await callRenderer('space', [params[0]]), ...params.slice(1))
  else if (['answer', 'spaces', 'state', 'newSession', 'closeSession'].includes(method)) result = await callRenderer(method, params) // 작업 공간 목록과 탭은 화면 쪽이 가진다
  else if (Object.hasOwn(REMOTE, method)) result = await handlers[REMOTE[method]](null, ...params)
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
