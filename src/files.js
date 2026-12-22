// 작업 폴더의 파일 목록과 내용. 모든 경로는 작업 폴더 기준이고 그 밖은 읽지 않는다.
const fs = require('node:fs')
const path = require('node:path')

const HIDDEN = new Set(['.git', '.DS_Store'])
const MAX_SIZE = 1024 * 1024

function inside(folder, name) {
  const target = path.resolve(folder, String(name))
  const relative = path.relative(folder, target)
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('작업 공간 밖의 경로입니다')
  return target
}

// 작업 폴더 자체는 바꾸거나 지우지 못하게 한다.
function entryPath(folder, file) {
  const target = inside(folder, file)
  if (target === path.resolve(folder)) throw new Error('작업 공간 폴더는 바꿀 수 없습니다')
  return target
}

function checkName(name) {
  const trimmed = String(name).trim()
  if (!trimmed || /[/\\\0]/.test(trimmed) || /^\.+$/.test(trimmed)) throw new Error('쓸 수 없는 이름입니다')
  return trimmed
}

async function createEntry(folder, dir, name, isFolder) {
  const target = path.join(inside(folder, dir), checkName(name))
  try {
    if (isFolder) await fs.promises.mkdir(target)
    else await fs.promises.writeFile(target, '', { flag: 'wx' }) // 이미 있으면 실패한다
  } catch (err) {
    throw new Error(err.code === 'EEXIST' ? '같은 이름이 이미 있습니다' : '만들지 못했습니다', { cause: err })
  }
}

// 바뀐 이름을 돌려준다. rename은 같은 이름의 파일을 말없이 덮어쓰므로 먼저 확인한다.
async function renameEntry(folder, file, name) {
  const from = entryPath(folder, file)
  const renamed = checkName(name)
  const to = path.join(path.dirname(from), renamed)
  try {
    const [old, existing] = await Promise.all([fs.promises.lstat(from), fs.promises.lstat(to).catch(() => null)])
    // 대소문자만 바꿀 때는 자기 자신이 나온다.
    if (existing && (existing.ino !== old.ino || existing.dev !== old.dev)) throw Object.assign(new Error(), { code: 'EEXIST' })
    await fs.promises.rename(from, to)
  } catch (err) {
    throw new Error(err.code === 'EEXIST' ? '같은 이름이 이미 있습니다' : '이름을 바꾸지 못했습니다', { cause: err })
  }
  return { from, to, name: renamed }
}

// 같은 폴더에 ‘이름 복사본’, ‘이름 복사본 2’…로 복사하고 새 이름을 돌려준다.
async function duplicateEntry(folder, file) {
  const from = entryPath(folder, file)
  try {
    const ext = (await fs.promises.stat(from).catch(() => null))?.isDirectory() ? '' : path.extname(from)
    const base = path.basename(from, ext)
    const taken = new Set((await fs.promises.readdir(path.dirname(from))).map((name) => name.normalize().toLowerCase()))
    let name
    for (let n = 1; !name || taken.has(name.normalize().toLowerCase()); n++) name = `${base} 복사본${n > 1 ? ` ${n}` : ''}${ext}`
    await fs.promises.cp(from, path.join(path.dirname(from), name), { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true })
    return { name }
  } catch (err) {
    throw new Error('복제하지 못했습니다', { cause: err })
  }
}

// 펼쳐 둔 폴더들을 한 번에 읽는다. 사라진 폴더는 결과에서 빠진다.
async function listDirs(folder, dirs) {
  const listed = await Promise.all(dirs.map(async (dir) => {
    const target = inside(folder, dir)
    try {
      const entries = await Promise.all((await fs.promises.readdir(target, { withFileTypes: true })).filter((e) => !HIDDEN.has(e.name)).map(async (e) => {
        const isDir = e.isSymbolicLink() ? await fs.promises.stat(path.join(target, e.name)).then((s) => s.isDirectory(), () => false) : e.isDirectory()
        return { name: e.name, dir: isDir }
      }))
      return [[dir, entries.sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, 'ko', { numeric: true }))]]
    } catch {
      return []
    }
  }))
  return Object.fromEntries(listed.flat())
}

// UTF-8이 아닌 글을 읽어 그대로 저장하면 깨지므로 열지 않는다.
const decode = (data) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data).replaceAll('\r\n', '\n')

async function readText(folder, name) {
  const target = inside(folder, name)
  const stat = await fs.promises.stat(target)
  if (!stat.isFile()) throw new Error('볼 수 없는 파일입니다')
  if (stat.size > MAX_SIZE) throw new Error('파일이 너무 큽니다')
  const data = await fs.promises.readFile(target)
  try {
    if (!data.includes(0)) return decode(data)
  } catch {}
  throw new Error('볼 수 없는 파일입니다')
}

module.exports = { checkName, createEntry, decode, duplicateEntry, entryPath, listDirs, readText, renameEntry }
