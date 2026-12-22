// 패키징하지 않은 Electron은 macOS 메뉴 막대에 'Electron'으로 나온다.
// 그 이름은 코드로 바꿀 수 없고 Electron.app의 Info.plist에서만 읽히므로 실행 전에 고쳐 둔다.
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { productName } = require('../package.json')

if (process.platform === 'darwin') {
  const plist = path.resolve(require('electron'), '../../Info.plist')
  const read = () => execFileSync('plutil', ['-extract', 'CFBundleName', 'raw', plist], { encoding: 'utf8' }).trim()
  if (read() !== productName) {
    for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
      execFileSync('plutil', ['-replace', key, '-string', productName, plist])
    }
  }
}
