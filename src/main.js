const { app, BrowserWindow, Menu, Notification, clipboard, dialog, ipcMain, nativeTheme, session, shell, webContents } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { createCore, lock, LOCAL } = require('./core')
const { createHosting } = require('./hosting')
const { createHosts, isRemote, spaceKey, terminalKey, parseSpace, parseTerminal } = require('./hosts')
const { createMirrors } = require('./mirror')
const { createUpdater } = require('./updater')
const diag = require('./diag')
diag.capture()
diag.add('app', `시작 v${app.getVersion()} · ${process.platform} ${process.arch} · Electron ${process.versions.electron}`)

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
core.events.on('terminal:data', (id, data) => send('terminal:data', id, data))
core.events.on('terminal:exit', (id) => send('terminal:exit', id))
// 원격 기기가 이 컴퓨터의 작업 공간에 연 터미널도 창에 탭으로 붙인다.
core.events.on('terminal:created', (id, meta, creator) => { if (creator !== LOCAL) send('terminal:created', id, meta) })
core.events.on('terminal:resize', (id, cols, rows) => send('terminal:resize', id, cols, rows))
core.events.on('boards:changed', () => send('boards:changed'))
core.events.on('web:open', (id, request) => send('web:open', id, request))

// ── 원격 작업 공간 ── 다른 컴퓨터(호스트)의 공유한 작업 공간. 폴더는 'miller://호스트/폴더', 터미널은 'miller://호스트#번호'로 온다.
// 다른 기기가 새로 연결되었다는 호스트의 알림은 OS 알림으로 띄운다.
const hosts = createHosts((channel, ...args) => {
  if (channel === 'hosts:status') diag.add('host', `${args[0]} ${args[1].status}${args[1].via ? ` (${args[1].via})` : ''}${args[1].error ? ` · ${args[1].error}` : ''}`)
  return channel === 'hosts:notice' ? notify(args[1]) : send(channel, ...args)
}, { dataDir: userData })
if (process.platform === 'win32') app.setAppUserModelId('Miller Code') // 없으면 윈도우가 알림을 보여 주지 않을 때가 있다
const shown = new Set() // 보이는 동안 잡아 둔다. 놓치면 가비지 컬렉션에 사라져 클릭을 받지 못한다
const notify = (body, title = 'Miller Code') => {
  if (!Notification.isSupported()) return
  const notification = new Notification({ title, body })
  shown.add(notification)
  const forget = () => shown.delete(notification)
  notification.on('click', () => { forget(); if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus() } })
  notification.on('close', forget)
  notification.show()
}
// 카드가 완료·결정 필요로 바뀌면 OS 알림을 띄운다. 창을 보고 있으면 보드에서 바로 보이니 띄우지 않는다.
core.events.on('card:status', ({ title, body }) => { if (!win?.isFocused()) notify(body, title) })

// 작업 폴더를 첫 인자로 받는 요청과 터미널 번호를 첫 인자로 받는 요청. 원격이면 그 호스트로 보낸다.
const SPACE_CHANNELS = new Set([
  'sessions:list', 'sessions:rename-session', 'sessions:rename', 'sessions:open', 'sessions:new', 'sessions:close',
  'epics:add', 'epics:rename', 'epics:remove', 'epics:close', 'epics:assign', 'epics:doc', 'epics:read',
  'board:load', 'board:read', 'board:read-all', 'board:answer', 'board:follow-up', 'board:add-task', 'board:add-request', 'board:cancel',
  'files:list', 'files:read', 'files:create', 'files:rename', 'files:duplicate', 'files:path', 'files:trash', 'files:upload',
  'document:read', 'document:save', 'git', 'terminal:create', 'tabs:load',
  'runners:list', 'runners:add', 'runners:spaces', 'runners:link', 'runners:remove',
])
const TERMINAL_CHANNELS = new Set(['terminal:attach', 'terminal:write', 'terminal:resize', 'terminal:kill', 'terminal:claim', 'terminal:size'])

async function remoteSpace(channel, key, args) {
  const { host, dir } = parseSpace(key)
  const conn = hosts.connection(host)
  await conn.ready()
  const toKey = (id) => (id === null || id === undefined ? id : terminalKey(host, id))
  switch (channel) {
    // 원격 공간을 열면 그 호스트에서 돌고 있는 터미널을 탭으로 붙인다(탭 상태는 저장하지 않는다).
    case 'tabs:load': {
      const live = await conn.call('tabs:live', dir)
      return { active: 0, floatActive: -1, floatOpen: false, tabs: live.map((t) => ({ area: 'main', kind: t.kind, attach: toKey(t.attach) })) }
    }
    case 'terminal:create':
    case 'sessions:open':
    case 'sessions:new':
      return toKey(await conn.call(channel, dir, ...args))
    case 'sessions:list': {
      const list = await conn.call(channel, dir)
      return { ...list, tabs: Object.fromEntries(Object.entries(list.tabs).map(([id, tab]) => [toKey(Number(id)), tab])) }
    }
    case 'sessions:rename':
      return conn.call(channel, dir, isRemote(args[0]) ? parseTerminal(args[0]).id : args[0], ...args.slice(1))
    case 'document:save': {
      const [options] = args
      return conn.call(channel, dir, isRemote(options?.dir) ? { ...options, dir: parseSpace(options.dir).dir } : options)
    }
    default:
      return conn.call(channel, dir, ...args)
  }
}

async function remoteTerminal(channel, key, args) {
  if (channel === 'terminal:attach') return hosts.subscribe(key)
  const { host, id } = parseTerminal(key)
  const conn = hosts.connection(host)
  if (channel === 'terminal:write' || channel === 'terminal:resize' || channel === 'terminal:kill') return conn.send(channel, id, ...args)
  return conn.call(channel, id, ...args)
}

function route(channel, args) {
  if (SPACE_CHANNELS.has(channel) && isRemote(args[0])) return remoteSpace(channel, args[0], args.slice(1))
  if (TERMINAL_CHANNELS.has(channel) && isRemote(args[0])) return remoteTerminal(channel, args[0], args.slice(1))
  return handlers[channel](...args)
}

const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args))
for (const channel of Object.keys(handlers)) {
  if (!['terminal:write', 'terminal:resize', 'terminal:kill', 'tabs:save', 'spaces:counts'].includes(channel)) handle(channel, (...args) => route(channel, args))
}
// 실행 위치(다른 컴퓨터에서 세션 돌리기)는 원격 공간(서버)의 것만 화면에서 다룬다. 이 컴퓨터의 공간은 고를 컴퓨터가 없는 것으로 보인다.
for (const channel of ['runners:list', 'runners:add', 'runners:spaces', 'runners:link', 'runners:remove']) {
  handle(channel, (dir, ...args) => {
    if (isRemote(dir)) return remoteSpace(channel, dir, args)
    if (channel === 'runners:list') return { self: require('node:os').hostname(), runners: [] }
    throw new Error('실행 위치는 다른 컴퓨터(서버)의 작업 공간에서 씁니다')
  })
}
ipcMain.on('terminal:write', (_e, id, data) => route('terminal:write', [id, data]))
ipcMain.on('terminal:resize', (_e, id, cols, rows) => route('terminal:resize', [id, cols, rows]))
ipcMain.on('terminal:kill', (_e, id) => route('terminal:kill', [id]))
// 원격 공간을 목록에서 빼면 그 터미널을 끄지 않고 보지만 않는다.
handle('terminal:detach', (id) => { if (isRemote(id)) hosts.unsubscribe(id) })
ipcMain.on('tabs:save', (e, states) => {
  try {
    handlers['tabs:save'](Object.fromEntries(Object.entries(states).filter(([dir]) => !isRemote(dir))))
  } catch (err) {
    console.error(err)
  }
  e.returnValue = null // 창을 닫을 때는 sendSync로 저장이 끝나길 기다린다
})

// 작업 공간 목록의 배지. 원격 공간은 호스트마다 한 번에 묻는다. 끊긴 호스트의 공간은 null.
handle('spaces:counts', async (folders) => {
  const local = folders.filter((dir) => !isRemote(dir))
  const localCounts = await handlers['spaces:counts'](local)
  const byHost = new Map()
  for (const dir of folders.filter(isRemote)) {
    const { host } = parseSpace(dir)
    if (!byHost.has(host)) byHost.set(host, hosts.connection(host).call('spaces').catch(() => null))
  }
  return Promise.all(folders.map(async (dir) => {
    if (!isRemote(dir)) return localCounts[local.indexOf(dir)]
    const { host, dir: path } = parseSpace(dir)
    const shared = await byHost.get(host)
    const space = shared?.find((s) => s.path === path)
    return space ? { decisions: space.decisions, unread: space.unread } : null
  }))
})

// 다른 컴퓨터 연결: 사용자가 적은 주소로 붙어 본다. 그 호스트가 공유한 작업 공간은 화면이 hosts:spaces로 받아 목록에 넣는다.
handle('hosts:connect', async (host) => {
  const conn = hosts.connection(String(host).trim())
  await conn.ready()
  return { host: conn.host, name: conn.name ?? conn.host }
})
handle('hosts:spaces', async (host) => {
  const conn = hosts.connection(String(host).trim())
  await conn.ready()
  const shared = await conn.call('spaces')
  return shared.map((s) => ({ path: spaceKey(conn.host, s.path), name: s.name, host: conn.name ?? conn.host }))
})
handle('hosts:status', () => hosts.status())
handle('hosts:reconnect', (host) => { hosts.connection(String(host)).retryNow() })
// 원격 작업 공간을 보는 동안 하단바에 그 호스트의 CPU·RAM도 보인다. 끊겼거나 옛 버전 호스트면 null.
handle('hosts:usage', (host) => hosts.connection(String(host)).call('system:usage').catch(() => null))
// 설정의 Claude 계정: 연결한 컴퓨터의 Claude 계정·한도를 그 컴퓨터에 묻는다(토큰은 그 컴퓨터 밖으로 나오지 않는다).
handle('hosts:claude', (host, method, ...args) => {
  if (method !== 'claude:account' && method !== 'claude:accounts') throw new Error('알 수 없는 요청입니다')
  return hosts.connection(String(host)).callWithin(20000, method, ...args)
})

// ── 복사본 모드 ── 원격 작업 공간의 파일을 이 컴퓨터 폴더에 받아 두고 호스트를 따라 맞춘다(호스트 → 이 컴퓨터 한쪽).
// 작업은 호스트에서 하고, 복사본에서는 로컬 터미널로 앱을 띄워 본다.
const mirrors = createMirrors(hosts, { dataDir: userData, send })
handle('mirror:list', () => mirrors.list())
handle('mirror:enable', (key, hostName) => {
  if (!isRemote(key)) throw new Error('원격 작업 공간만 미러를 둘 수 있습니다')
  return mirrors.enable(key, hostName ? String(hostName) : undefined)
})
handle('mirror:disable', (key) => mirrors.disable(key))
handle('mirror:sync', (key) => mirrors.sync(key))
handle('mirror:reveal', (key) => {
  const dir = mirrors.dirOf(key)
  if (dir) shell.openPath(dir)
})
// 복사본 폴더에서 도는 이 컴퓨터의 터미널. 탭은 원격 공간에 붙는다.
handle('mirror:terminal', (key) => {
  const dir = mirrors.dirOf(key)
  if (!dir) throw new Error('이 작업 공간에는 미러가 없습니다')
  return handlers['terminal:create'](dir, { kind: '로컬 터미널' })
})
// 연결 코드로 다른 컴퓨터를 등록한다(릴레이를 거친다). 그 호스트의 공유 작업 공간을 돌려준다.
handle('hosts:pair', async (code) => {
  const { host } = await hosts.pair(String(code))
  return host
})

// ── 테마 ──
// 설정의 테마(system/dark/light)를 nativeTheme으로 정하면 화면의 CSS(prefers-color-scheme)가 따른다.
// 창이 뜨기 전에 맞는 색으로 시작하도록 main이 따로 적어 둔다.
const THEMES = ['system', 'dark', 'light']
const themeFile = () => path.join(app.getPath('userData'), 'theme')
const windowColors = () => (nativeTheme.shouldUseDarkColors
  ? { background: '#161412', overlay: { color: '#1d1a17', symbolColor: '#a69c91' } }
  : { background: '#ffffff', overlay: { color: '#faf8f5', symbolColor: '#6a6158' } })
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

// ── 웹 탭 ──
// 웹 탭은 <webview>로 띄운다. 띄운 페이지가 이 앱의 권한(터미널, 파일)에 닿지 않게 preload와 Node 없이 샌드박스로 돌리고,
// 저장소도 따로 쓴다. 권한 요청·다운로드·새 창은 막고, http(s) 말고는 열지 않는다(file:로 로컬 파일을 읽지 못하게).
const WEB_PARTITION = 'persist:web-tab'
const webUrl = (url) => { try { return ['http:', 'https:'].includes(new URL(url).protocol) } catch { return false } }
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (event, prefs, params) => {
    delete prefs.preload
    Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false })
    if (contents !== win?.webContents || params.partition !== WEB_PARTITION || !webUrl(params.src)) event.preventDefault()
  })
  if (contents.getType() !== 'webview') return
  contents.setWindowOpenHandler(({ url }) => { if (webUrl(url)) shell.openExternal(url); return { action: 'deny' } }) // 새 창은 기본 브라우저로
  const guard = (e, url) => { if (!webUrl(url)) e.preventDefault() }
  contents.on('will-navigate', guard)
  contents.on('will-redirect', guard)
})
app.whenReady().then(() => {
  const web = session.fromPartition(WEB_PARTITION)
  web.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  web.setPermissionCheckHandler(() => false)
  web.on('will-download', (e) => e.preventDefault())
  // 탐색 막기를 건너뛰는 길(앱이 직접 loadURL 하는 경우)까지 막는다: 이 저장소에서는 file:을 아예 읽지 못한다.
  web.protocol.handle('file', () => new Response('웹 탭에서는 로컬 파일을 열 수 없습니다', { status: 403 }))
})
// 이 창의 웹 탭만 다룬다.
const webTab = (id) => {
  const wc = webContents.fromId(id)
  if (!wc || wc.getType() !== 'webview' || wc.hostWebContents !== win?.webContents) throw new Error('웹 탭이 아닙니다')
  return wc
}
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
// 휴대폰처럼 보기: DevTools의 기기 모드와 같은 설정(390 폭 모바일 뷰포트, 터치, 3배율, 아이폰 UA). 높이는 화면의 웹 칸 높이를 받는다.
handle('web:mobile', async (id, on, height = 844) => {
  const wc = webTab(id)
  const dbg = wc.debugger
  if (!dbg.isAttached()) dbg.attach('1.3')
  if (on) {
    const h = Math.max(200, Math.min(2000, Math.round(Number(height) || 844)))
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: h, screenWidth: 390, screenHeight: h, deviceScaleFactor: 3, mobile: true })
    await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
    await dbg.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' })
    await dbg.sendCommand('Emulation.setUserAgentOverride', { userAgent: IPHONE_UA, platform: 'iPhone' })
  } else {
    await dbg.sendCommand('Emulation.clearDeviceMetricsOverride')
    await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false })
    await dbg.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: false })
    await dbg.sendCommand('Emulation.setUserAgentOverride', { userAgent: wc.session.getUserAgent() })
  }
})
handle('web:devtools', (id) => { const wc = webTab(id); if (wc.isDevToolsOpened()) wc.closeDevTools(); else wc.openDevTools({ mode: 'detach' }) })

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
    webPreferences: { preload: path.join(__dirname, 'preload.js'), webviewTag: true }, // webviewTag: 웹 탭
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.on('closed', () => { if (!keepTerminals) core.killAll(); win = null })
  win.loadFile(path.join(__dirname, 'index.html'))
}

handle('folder:open', async (recent) => {
  if (isRemote(recent)) {
    const { host, dir } = parseSpace(recent)
    const conn = hosts.connection(host)
    await conn.ready()
    const space = await conn.call('space', dir)
    return { path: recent, name: space.name, host: conn.name ?? host }
  }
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

// 원격 터미널에 붙여 넣기: 이미지가 있으면 PNG(base64)를, 없으면 글을 준다.
handle('clipboard:read', async () => {
  for (const item of await clipboard.read()) {
    if (item.types.includes('image/png')) return { image: Buffer.from(await (await item.getType('image/png')).arrayBuffer()).toString('base64') }
  }
  return { text: await clipboard.readText() }
})
handle('files:copy-path', async (dir, file) => clipboard.writeText(await route('files:path', [dir, file])))
// 작업 공간 폴더를 Finder(파일 관리자)에서 연다. 이 컴퓨터의 공간만 된다.
handle('space:reveal', async (dir) => {
  if (isRemote(dir)) throw new Error('다른 컴퓨터의 작업 공간은 Finder에서 열 수 없습니다')
  const error = await shell.openPath(dir)
  if (error) throw new Error(error)
})
handle('files:reveal', (dir, file) => {
  if (isRemote(dir)) throw new Error('다른 컴퓨터의 파일은 Finder에서 열 수 없습니다')
  shell.showItemInFolder(handlers['files:path'](dir, file))
})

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
let blockedBy = null
if (!app.requestSingleInstanceLock()) app.exit()
// 헤드리스 서버(server.js)가 같은 데이터 폴더로 돌고 있으면 켜지 않는다. 터미널과 카드가 엉킨다.
// 업데이트로 다시 켤 때는 앞의 앱이 끝나기를 잠깐 기다린다.
else {
  let holder = lock(userData)
  for (let waited = 0; holder && waited < 3000; waited += 100) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    holder = lock(userData)
  }
  blockedBy = holder
}
app.on('second-instance', () => {
  if (quitting) return app.relaunch() // 꺼지는 중에 다시 켰다면 마저 끈 다음 새로 켠다
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  app.focus({ steal: true })
})

app.whenReady().then(async () => {
  if (blockedBy) {
    dialog.showErrorBox('Miller Code 서버가 돌고 있습니다', `이 컴퓨터에서 헤드리스 서버(프로세스 ${blockedBy})가 같은 데이터를 쓰고 있습니다. 서버를 끄고 다시 켜세요.\n(systemctl --user stop miller-server)`)
    return app.exit(1)
  }
  await core.ensureHost().catch((err) => console.error('터미널 호스트를 띄우지 못했습니다', err))
  nativeTheme.themeSource = THEMES.find((t) => t === (fs.existsSync(themeFile()) && fs.readFileSync(themeFile(), 'utf8').trim())) ?? 'system'
  app.dock?.setIcon(path.join(__dirname, '../assets/icon.png')) // 패키징 전에는 Electron 기본 아이콘이 Dock에 나온다
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu))
  core.watchBoards()
  hosting.configureRelay()
  createWindow()
  mirrors.init()
  // 설치판은 GitHub Releases에서 새 버전을 찾고, 소스에서 돌릴 때는 코드가 바뀌면 알린다.
  if (updater) updater.start()
  else for (const dir of [__dirname, core.pluginDir]) {
    fs.watch(dir, { recursive: true }, (_e, file) => { if (/\.(js|ts|tsx|css|html|json)$/.test(file ?? '')) send('code:changed') })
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
app.on('before-quit', () => { quitting = true; hosting.close(); hosts.close() })

// ── 원격 ── 공유한 작업 공간을 휴대폰과 다른 컴퓨터에 연다.
const hosting = createHosting(core, {
  onChanged: () => send('boards:changed'),
  onPaired: (device) => { notify(`새 기기가 연결되었습니다: ${device.name}`); send('relay:status', hosting.relay.status()) },
  onRelayStatus: (status) => { diag.add('relay', `${status.status}${status.error ? ` · ${status.error}` : ''}`); send('relay:status', status) },
  log: (message) => console.log(message),
})
// 릴레이: Tailscale 없는 기기가 이 컴퓨터에 붙는 길. 기기는 연결 코드로 등록한다.
const relayInfo = () => ({ ...hosting.relay.status(), url: core.hostSettings().relay?.url ?? '', hasSecret: !!core.hostSettings().relay?.secret, devices: hosting.relay.devices() })
handle('relay:get', () => relayInfo())
handle('relay:set', (config) => {
  const url = String(config?.url ?? '').trim().replace(/\/+$/, '')
  if (url && !/^https?:\/\//.test(url)) throw new Error('릴레이 주소는 https://로 시작해야 합니다')
  const secret = config?.secret === undefined ? core.hostSettings().relay?.secret : String(config.secret).trim()
  core.changeHost({ relay: url ? { url, secret } : null })
  hosting.configureRelay()
  return relayInfo()
})
handle('relay:code', () => hosting.relay.createCode())
handle('relay:revoke', (id) => { hosting.relay.revoke(String(id)); return relayInfo() })
handle('remote:set', async (enabled) => {
  core.changeHost({ remote: !!enabled })
  if (!enabled) return void hosting.stop()
  try {
    return await hosting.start()
  } catch (err) {
    return { error: err.message }
  }
})
app.on('window-all-closed', () => app.quit())
// ── 업데이트 ── 설치판만. 상태는 { version, ready, manual }(src/updater.js)
const updater = app.isPackaged ? createUpdater({ shell, send: (state) => send('update:status', state) }) : null
handle('update:get', () => updater?.state ?? null)
handle('app:version', () => app.getVersion())
// 진단 기록: 지금 상태 요약 + 최근 기록. 창의 오류도 'diag:add'로 받아 같이 남긴다.
handle('diag:get', () => diag.report([
  `Miller Code v${app.getVersion()} · ${process.platform} ${process.arch} · Electron ${process.versions.electron}`,
  ...Object.entries(hosts.status()).map(([host, s]) => `컴퓨터 ${host}: ${s.status}${s.via ? ` (${s.via})` : ''}${s.error ? ` · ${s.error}` : ''}`),
  `릴레이: ${hosting.relay.status().status}`,
]))
handle('diag:add', (message) => diag.add('창', String(message)))
handle('diag:clear', () => diag.clear())
ipcMain.on('app:relaunch', async () => {
  if (updater) {
    if (updater.state?.manual) return updater.apply() // macOS: 릴리스 페이지를 연다
    if (!updater.state?.ready) return
    // 설치 파일이 앱 파일을 바꿔야 하므로 터미널(과 그 호스트 프로세스)을 먼저 끈다. Windows는 도는 프로그램의 파일을 바꾸지 못한다.
    await core.killAllAndWait()
    return updater.apply()
  }
  // 다시 켜기만 하면 메인 프로세스만 새 코드가 되고 화면(build/ui.js)은 예전 것이 남는다. 먼저 다시 묶는다.
  try {
    await require('../scripts/build').build()
  } catch (err) {
    return dialog.showErrorBox('업데이트하지 못했습니다', `화면 코드를 빌드하지 못했습니다.\n\n${err.message}`)
  }
  keepTerminals = true // 새 버전으로 다시 켜도 터미널은 호스트에서 계속 돈다
  app.relaunch()
  app.quit()
})
