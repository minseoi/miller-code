// 오른쪽 사이드바의 파일 탭

const INDENT = 14
let fileFolder = null
let fileDirs = {} // 펼친 폴더 -> 그 안의 항목
let fileRequest = 0
const openDirs = new Set()
let draft = null // 새 이름을 입력 중인 줄. 그동안은 목록을 다시 그리지 않는다

async function refreshFiles() {
  if ($('files').hidden || $('right').hidden || $('workspace').hidden || !currentFolder) return
  if (fileFolder !== currentFolder) {
    fileFolder = currentFolder
    draft = null
    openDirs.clear()
    $('file-tree').replaceChildren()
    fileDirs = {}
  }
  if (draft) return
  const current = ++fileRequest
  const loaded = await millerCode.listFiles(['', ...openDirs])
  if (draft || current !== fileRequest || JSON.stringify(loaded) === JSON.stringify(fileDirs)) return
  fileDirs = loaded
  renderFiles()
}

function renderFiles() {
  const focused = document.activeElement?.dataset.file
  const rows = []
  const add = (dir, depth) => {
    for (const entry of fileDirs[dir] ?? []) {
      const file = dir ? `${dir}/${entry.name}` : entry.name
      rows.push(renderEntry(entry, file, depth))
      if (entry.dir && openDirs.has(file)) add(file, depth + 1)
    }
  }
  add('', 0)
  $('file-tree').replaceChildren(...rows)
  if (focused) rows.find((r) => r.dataset.file === focused)?.focus()
}

function fileIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.append(document.createElementNS(svg.namespaceURI, 'use'))
  svg.firstChild.setAttribute('href', `#icon-${name}`)
  return svg
}

function renderEntry(entry, file, depth) {
  const row = el('button', entry.dir ? 'file dir' : 'file', entry.name)
  row.prepend(fileIcon(!entry.dir ? 'file' : openDirs.has(file) ? 'folder-open' : 'folder'))
  row.dataset.file = file
  row.title = file
  row.style.paddingLeft = `${8 + depth * INDENT + (entry.dir ? 0 : 16)}px`
  row.setAttribute('role', 'treeitem')
  row.setAttribute('aria-level', depth + 1)
  if (entry.dir) row.setAttribute('aria-expanded', openDirs.has(file))
  row.onclick = () => (entry.dir ? toggleDir(file) : openFile(file))
  return row
}

async function toggleDir(dir) {
  if (openDirs.delete(dir)) {
    for (const child of openDirs) if (child.startsWith(`${dir}/`)) openDirs.delete(child)
  } else openDirs.add(dir)
  await refreshFiles()
}

// 텍스트 탭으로 연다. 이미 열려 있으면 그 탭으로 간다.
async function openFile(name) {
  const { value, file, error } = await millerCode.readFile(name)
  $('file-error').textContent = error ?? ''
  if (error) return
  const open = [...tabs].find(([, t]) => t.file === file)
  if (open) activate(open[0])
  else newText({ name: name.slice(name.lastIndexOf('/') + 1), file, content: value, saved: value })
}

$('file-tree').onkeydown = (e) => {
  const row = e.target.closest('.file')
  if (!row) return
  const expanded = row.getAttribute('aria-expanded')
  if (e.key === 'ArrowDown') row.nextElementSibling?.focus()
  else if (e.key === 'ArrowUp') row.previousElementSibling?.focus()
  else if (e.key === 'ArrowRight' && expanded === 'false') toggleDir(row.dataset.file)
  else if (e.key === 'ArrowLeft' && expanded === 'true') toggleDir(row.dataset.file)
  else return
  e.preventDefault()
}

// 폴더에서 열면 그 폴더 안에, 파일에서 열면 같은 폴더에, 빈 곳에서 열면 작업 폴더에 만든다.
let menuDir = ''
let menuFile = ''
$('files').oncontextmenu = (e) => {
  if (e.target.closest('.draft')) return
  e.preventDefault()
  const row = e.target.closest('.file')
  const file = row?.dataset.file ?? ''
  menuFile = file
  $('file-actions').hidden = !file
  $('file-error').textContent = ''
  menuDir = row?.classList.contains('dir') ? file : file.slice(0, Math.max(0, file.lastIndexOf('/')))
  $('file-menu').style.left = `${Math.min(e.clientX, innerWidth - 170)}px`
  $('file-menu').showPopover()
  $('file-menu').style.top = `${Math.min(e.clientY, innerHeight - $('file-menu').offsetHeight - 8)}px`
}

const joinFile = (dir, name) => (dir ? `${dir}/${name}` : name)
const fileRow = (file) => [...$('file-tree').children].find((r) => r.dataset.file === file)

async function createIn(dir, folder) {
  $('file-menu').hidePopover()
  if (dir) openDirs.add(dir)
  await refreshFiles()
  startDraft({
    dir,
    label: folder ? '새 폴더 이름' : '새 파일 이름',
    place: (row) => { if (dir && fileRow(dir)) fileRow(dir).after(row); else $('file-tree').prepend(row) },
    submit: (name) => millerCode.createFile(dir, name, folder),
    done: folder ? undefined : openFile,
  })
}

function renameFile(file) {
  $('file-menu').hidePopover()
  const row = fileRow(file)
  if (!row) return
  const slash = file.lastIndexOf('/')
  const dir = file.slice(0, Math.max(0, slash))
  startDraft({
    dir,
    label: '새 이름',
    value: file.slice(slash + 1),
    isDir: row.classList.contains('dir'),
    place: (input) => { row.hidden = true; row.after(input) },
    cancel: () => { row.hidden = false },
    submit: async (name) => {
      const result = await millerCode.renameFile(file, name)
      if (!result.error) followRename(file, joinFile(dir, result.name), result)
      return result
    },
  })
}

// 펼쳐 둔 폴더와 열어 둔 문서가 새 경로를 따라가게 한다.
function followRename(file, renamed, { from, to }) {
  for (const open of [...openDirs]) {
    if (open !== file && !open.startsWith(`${file}/`)) continue
    openDirs.delete(open)
    openDirs.add(renamed + open.slice(file.length))
  }
  for (const t of tabs.values()) {
    if (t.file !== from && !t.file?.startsWith(`${from}/`)) continue
    t.file = to + t.file.slice(from.length)
    t.name = t.file.slice(t.file.lastIndexOf('/') + 1)
    showTitle(t)
    showBar(t)
  }
}

// 트리 안에서 이름을 입력받는다. submit이 오류를 돌려주면 입력칸 아래에 보여 준다.
function startDraft({ dir, label, value = '', isDir = false, place, submit, done, cancel: undo }) {
  if (draft) return
  const input = el('input')
  input.setAttribute('aria-label', label)
  input.value = value
  input.spellcheck = false
  const error = el('p')
  error.setAttribute('role', 'alert')
  const row = draft = el('div', 'draft')
  row.style.paddingLeft = `${dir ? 8 + dir.split('/').length * INDENT : 8}px`
  row.append(input, error)

  let busy = false
  const cancel = () => {
    if (draft !== row) return
    draft = null
    row.remove()
    undo?.()
    refreshFiles()
  }
  const finish = async (leaving) => {
    if (busy || draft !== row) return
    const name = input.value.trim()
    if (!name || name === value) return cancel()
    busy = true
    const result = await submit(name)
    busy = false
    if (draft !== row) return
    if (result.error) {
      if (leaving) return cancel()
      error.textContent = result.error
      return
    }
    draft = null
    row.remove()
    await refreshFiles()
    if (leaving) return
    if (done) done(joinFile(dir, name))
    else fileRow(joinFile(dir, name))?.focus()
  }
  input.oninput = () => { error.textContent = '' }
  input.onblur = () => finish(true)
  input.onkeydown = (e) => {
    if (e.isComposing) return // 한글 조합 중의 Enter는 글자 확정용
    if (e.key === 'Enter') finish(false)
    else if (e.key === 'Escape') { cancel(); fileRow(joinFile(dir, value))?.focus() }
  }
  place(row)
  input.focus()
  const dot = value.lastIndexOf('.')
  input.setSelectionRange(0, isDir || dot < 1 ? value.length : dot) // 확장자는 남기고 고르게 한다
}

$('new-file').onclick = () => createIn(menuDir, false)
$('new-folder').onclick = () => createIn(menuDir, true)
$('rename-file').onclick = () => renameFile(menuFile)

async function duplicateFile(file) {
  const { name, error } = await millerCode.duplicateFile(file)
  $('file-error').textContent = error ?? ''
  if (error) return
  await refreshFiles()
  fileRow(joinFile(file.slice(0, Math.max(0, file.lastIndexOf('/'))), name))?.focus()
}

async function trashFile(file) {
  if (!await ask(`‘${file.slice(file.lastIndexOf('/') + 1)}’ 항목을 삭제할까요?`, '휴지통으로 옮깁니다.', '삭제')) return
  const { target, error } = await millerCode.trashFile(file)
  $('file-error').textContent = error ?? ''
  if (error) return
  for (const open of [...openDirs]) if (open === file || open.startsWith(`${file}/`)) openDirs.delete(open)
  // 열어 둔 문서는 글을 잃지 않게 저장하지 않은 문서로 남긴다.
  for (const t of tabs.values()) {
    if (t.file !== target && !t.file?.startsWith(`${target}/`)) continue
    Object.assign(t, { file: null, saved: '' })
    showTitle(t)
    showDirty(t)
    showBar(t)
  }
  refreshFiles()
}

for (const [button, action] of [['duplicate-file', duplicateFile], ['copy-path', millerCode.copyFilePath], ['reveal-file', millerCode.revealFile], ['trash-file', trashFile]]) {
  $(button).onclick = () => { $('file-menu').hidePopover(); action(menuFile) }
}
setInterval(refreshFiles, 5000)
addEventListener('focus', refreshFiles)
