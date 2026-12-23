// 휴지통으로 옮긴다. Electron 앱 안이면 Electron이 OS에 맡기고, 헤드리스 서버(node)면 직접 옮긴다.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// 이름이 겹치면 " 2", " 3"을 붙인다.
function freeName(dir, name, taken = (n) => fs.existsSync(path.join(dir, n))) {
  if (!taken(name)) return name
  const ext = path.extname(name)
  const base = name.slice(0, name.length - ext.length)
  for (let n = 2; ; n++) if (!taken(`${base} ${n}${ext}`)) return `${base} ${n}${ext}`
}

// 다른 디스크면 rename이 안 되므로 복사한 뒤 지운다.
async function move(from, to) {
  try {
    await fs.promises.rename(from, to)
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    await fs.promises.cp(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
    await fs.promises.rm(from, { recursive: true, force: true })
  }
}

// freedesktop.org 휴지통 규격: files/에 옮기고 info/에 원래 위치와 지운 시각을 적는다(파일 관리자의 '되돌리기'가 읽는다).
async function trashLinux(target) {
  const root = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'Trash')
  const files = path.join(root, 'files')
  const info = path.join(root, 'info')
  await fs.promises.mkdir(files, { recursive: true, mode: 0o700 })
  await fs.promises.mkdir(info, { recursive: true, mode: 0o700 })
  const name = freeName(files, path.basename(target), (n) => fs.existsSync(path.join(files, n)) || fs.existsSync(path.join(info, `${n}.trashinfo`)))
  const deleted = new Date().toISOString().slice(0, 19)
  await fs.promises.writeFile(path.join(info, `${name}.trashinfo`), `[Trash Info]\nPath=${encodeURI(target)}\nDeletionDate=${deleted}\n`, { flag: 'wx' })
  await move(target, path.join(files, name))
}

async function trashMac(target) {
  const dir = path.join(os.homedir(), '.Trash')
  await move(target, path.join(dir, freeName(dir, path.basename(target))))
}

const electronShell = () => {
  if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) return null
  return require('electron').shell
}

async function trash(target) {
  await fs.promises.lstat(target) // 없는 파일이면 여기서 오류
  const shell = electronShell()
  if (shell) return shell.trashItem(target)
  if (process.platform === 'darwin') return trashMac(target)
  if (process.platform === 'win32') throw new Error('휴지통을 쓸 수 없습니다')
  return trashLinux(target)
}

module.exports = { trash, trashLinux }
