const { contextBridge, ipcRenderer } = require('electron')

const on = (channel) => (fn) => { ipcRenderer.on(channel, (_e, ...args) => fn(...args)) }

contextBridge.exposeInMainWorld('millerCode', {
  openFolder: (recent) => ipcRenderer.invoke('folder:open', recent),
  listSessions: (dir) => ipcRenderer.invoke('sessions:list', dir),
  spaceCounts: (folders) => ipcRenderer.invoke('spaces:counts', folders),
  renameSession: (dir, terminalId, name) => ipcRenderer.invoke('sessions:rename', dir, terminalId, name),
  renameSessionById: (dir, id, name) => ipcRenderer.invoke('sessions:rename-session', dir, id, name),
  createTerminal: (dir, options) => ipcRenderer.invoke('terminal:create', dir, options),
  attachTerminal: (id) => ipcRenderer.invoke('terminal:attach', id),
  loadTabs: (dir) => ipcRenderer.invoke('tabs:load', dir),
  saveTabs: (states) => ipcRenderer.send('tabs:save', states),
  saveTabsSync: (states) => ipcRenderer.sendSync('tabs:save', states),
  usage: () => ipcRenderer.invoke('system:usage'),
  write: (id, data) => ipcRenderer.send('terminal:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('terminal:resize', id, cols, rows),
  kill: (id) => ipcRenderer.send('terminal:kill', id),
  loadBoard: (dir, session) => ipcRenderer.invoke('board:load', dir, session),
  moveCard: (dir, ...args) => ipcRenderer.invoke('board:move', dir, ...args),
  markRead: (dir, session, id) => ipcRenderer.invoke('board:read', dir, session, id),
  listFiles: (dir, dirs) => ipcRenderer.invoke('files:list', dir, dirs),
  readFile: (dir, file) => ipcRenderer.invoke('files:read', dir, file),
  createFile: (dir, parent, name, isFolder) => ipcRenderer.invoke('files:create', dir, parent, name, isFolder),
  renameFile: (dir, file, name) => ipcRenderer.invoke('files:rename', dir, file, name),
  duplicateFile: (dir, file) => ipcRenderer.invoke('files:duplicate', dir, file),
  copyFilePath: (dir, file) => ipcRenderer.invoke('files:copy-path', dir, file),
  revealFile: (dir, file) => ipcRenderer.invoke('files:reveal', dir, file),
  trashFile: (dir, file) => ipcRenderer.invoke('files:trash', dir, file),
  pickFolder: (dir) => ipcRenderer.invoke('folder:pick', dir),
  readDocument: (dir, file) => ipcRenderer.invoke('document:read', dir, file),
  saveDocument: (dir, options) => ipcRenderer.invoke('document:save', dir, options),
  git: (dir, action, ...args) => ipcRenderer.invoke('git', dir, action, ...args),
  epics: (dir, action, ...args) => ipcRenderer.invoke(`epics:${action}`, dir, ...args), // add, rename, close, remove, assign, doc
  setTheme: (theme) => ipcRenderer.invoke('theme:set', theme),
  setRemote: (enabled) => ipcRenderer.invoke('remote:set', enabled),
  // 휴대폰에서 온 요청을 창이 처리하고 결과를 돌려준다.
  onRemoteCall: (fn) => ipcRenderer.on('remote:call', async (_e, id, method, args) => {
    try {
      ipcRenderer.send('remote:reply', id, { result: await fn(method, args) })
    } catch (err) {
      ipcRenderer.send('remote:reply', id, { error: err.message })
    }
  }),
  onBoardsChanged: on('boards:changed'),
  onData: on('terminal:data'),
  onExit: on('terminal:exit'),
  onCommand: on('command'),
  onCodeChanged: on('code:changed'),
  relaunch: () => ipcRenderer.send('app:relaunch'),
})
