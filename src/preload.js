const { contextBridge, ipcRenderer } = require('electron')

const on = (channel) => (fn) => { ipcRenderer.on(channel, (_e, ...args) => fn(...args)) }

contextBridge.exposeInMainWorld('millerCode', {
  openFolder: (recent) => ipcRenderer.invoke('folder:open', recent),
  listSessions: (folder) => ipcRenderer.invoke('sessions:list', folder),
  spaceCounts: (folders) => ipcRenderer.invoke('spaces:counts', folders),
  renameSession: (terminalId, name) => ipcRenderer.invoke('sessions:rename', terminalId, name),
  renameSessionById: (id, name) => ipcRenderer.invoke('sessions:rename-session', id, name),
  createTerminal: (options) => ipcRenderer.invoke('terminal:create', options),
  attachTerminal: (id) => ipcRenderer.invoke('terminal:attach', id),
  loadTabs: (folder) => ipcRenderer.invoke('tabs:load', folder),
  saveTabs: (states) => ipcRenderer.send('tabs:save', states),
  saveTabsSync: (states) => ipcRenderer.sendSync('tabs:save', states),
  usage: () => ipcRenderer.invoke('system:usage'),
  write: (id, data) => ipcRenderer.send('terminal:write', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('terminal:resize', id, cols, rows),
  kill: (id) => ipcRenderer.send('terminal:kill', id),
  loadBoard: (session) => ipcRenderer.invoke('board:load', session),
  moveCard: (...args) => ipcRenderer.invoke('board:move', ...args),
  markRead: (session, id) => ipcRenderer.invoke('board:read', session, id),
  listFiles: (dirs) => ipcRenderer.invoke('files:list', dirs),
  readFile: (file) => ipcRenderer.invoke('files:read', file),
  createFile: (dir, name, isFolder) => ipcRenderer.invoke('files:create', dir, name, isFolder),
  renameFile: (file, name) => ipcRenderer.invoke('files:rename', file, name),
  duplicateFile: (file) => ipcRenderer.invoke('files:duplicate', file),
  copyFilePath: (file) => ipcRenderer.invoke('files:copy-path', file),
  revealFile: (file) => ipcRenderer.invoke('files:reveal', file),
  trashFile: (file) => ipcRenderer.invoke('files:trash', file),
  pickFolder: (dir) => ipcRenderer.invoke('folder:pick', dir),
  readDocument: (file) => ipcRenderer.invoke('document:read', file),
  saveDocument: (options) => ipcRenderer.invoke('document:save', options),
  git: (action, ...args) => ipcRenderer.invoke('git', action, ...args),
  epics: (action, ...args) => ipcRenderer.invoke(`epics:${action}`, ...args), // add, rename, close, remove, assign, doc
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
