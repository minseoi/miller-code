// 설치판의 새 버전 확인. GitHub Releases의 latest*.yml을 본다(.github/workflows/desktop-release.yml이 올린다).
// Windows·Linux(AppImage)는 뒤에서 받아 두었다가 누르면 설치하고 다시 켠다.
// macOS는 Apple 인증서로 서명하지 않은 앱을 자동 업데이트할 수 없어서 알리기만 하고, 누르면 릴리스 페이지를 연다.
// 소스에서 돌릴 때(npm start)는 쓰지 않는다. 그때는 main.js가 코드가 바뀌면 알린다.
const RELEASES = 'https://github.com/minseoi/miller-code/releases/latest'
const CHECK_EVERY = 4 * 60 * 60 * 1000

// send(state)로 창에 알린다. state: null | { version, ready, manual }
// ready: 받아 두어 바로 설치할 수 있다. manual: 직접 받아 설치해야 한다(macOS).
function createUpdater({ shell, send, log = console.error }) {
  const { autoUpdater } = require('electron-updater')
  const manual = process.platform === 'darwin'
  let state = null
  const set = (change) => { state = { ...state, ...change, manual }; send(state) }

  autoUpdater.autoDownload = !manual
  autoUpdater.autoInstallOnAppQuit = !manual // 버튼을 누르지 않고 그냥 꺼도 다음에 켤 때 새 버전이다
  autoUpdater.logger = null
  autoUpdater.on('update-available', (info) => set({ version: info.version, ready: false }))
  autoUpdater.on('update-downloaded', (info) => set({ version: info.version, ready: true }))
  autoUpdater.on('error', (err) => log('업데이트를 확인하지 못했습니다', err?.message ?? err))

  const check = () => autoUpdater.checkForUpdates().catch((err) => log('업데이트를 확인하지 못했습니다', err?.message ?? err))
  return {
    start() {
      setTimeout(check, 10 * 1000) // 켜자마자 네트워크를 쓰지 않게 조금 뒤에 본다
      setInterval(check, CHECK_EVERY).unref?.()
    },
    get state() { return state },
    // 받아 둔 새 버전을 설치하고 다시 켠다. macOS는 릴리스 페이지를 연다.
    apply() {
      if (!state) return false
      if (manual) { shell.openExternal(RELEASES); return false }
      if (!state.ready) return false
      autoUpdater.quitAndInstall(true, true) // 설치 창 없이 설치하고 다시 켠다
      return true
    },
  }
}

module.exports = { createUpdater, RELEASES }
