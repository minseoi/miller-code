// 화면 코드를 build/로 묶는다. npm run build와, 앱의 '새 버전으로 업데이트'가 다시 켜기 전에 같이 쓴다.
const path = require('node:path')

const root = path.join(__dirname, '..')

async function build() {
  const esbuild = require('esbuild')
  const common = { bundle: true, minify: true, logLevel: 'warning', absWorkingDir: root }
  await Promise.all([
    esbuild.build({ ...common, entryPoints: ['src/editor.js'], globalName: 'MillerCodeEditor', outfile: 'build/editor.js' }),
    esbuild.build({ ...common, entryPoints: ['src/ui/index.tsx'], jsx: 'automatic', outfile: 'build/ui.js' }),
  ])
}

module.exports = { build }

if (require.main === module) build().catch(() => { process.exitCode = 1 })
