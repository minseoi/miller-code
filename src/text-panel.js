// 텍스트 탭: 마크다운 편집과 저장. 저장하지 않은 글도 탭과 함께 되살린다.

const TOOLS = [
  ['h1', 'H1', '제목 1'], ['h2', 'H2', '제목 2'], ['h3', 'H3', '제목 3'],
  ['bold', 'B', '굵게'], ['italic', 'I', '기울임'], ['strike', 'S', '취소선'], ['code', '<>', '코드'],
  ['bulletList', '•', '목록'], ['orderedList', '1.', '번호 목록'], ['taskList', '☑', '할 일 목록'],
  ['blockquote', '❝', '인용'], ['codeBlock', '{ }', '코드 블록'], ['table', '⊞', '표'],
]

const isDirty = (t) => t.saved !== undefined && t.term.getText() !== t.saved
const isMarkdown = (t) => !t.file || /\.(md|markdown)$/i.test(t.name)
// 마크다운이 아닌 파일은 소스로만 편집한다.
const showBar = (t) => { t.pane.querySelector('.text-bar').hidden = !isMarkdown(t) && !t.term.isRich() }
const showDirty = (t) => t.tab.classList.toggle('dirty', isDirty(t))

// content, name, file, saved, rich는 저장된 탭을 되살릴 때만 넘어온다.
function newText({ folder = currentFolder, name, content = '', file = null, saved = '', rich = false } = {}) {
  const id = `text-${crypto.randomUUID()}`
  const t = addTab(id, { area: 'main', folder, kind: '텍스트', name: numberedName('텍스트', name), file, saved })
  t.pane.classList.add('text')
  const bar = el('div', 'text-bar')
  const tools = el('div', 'text-tools')
  const notice = el('span', 'text-notice')
  notice.setAttribute('role', 'status')
  const modes = el('div', 'text-modes')
  const body = el('div', 'text-body')
  bar.append(tools, notice, modes)
  t.pane.append(bar, body)

  const showTools = () => {
    tools.hidden = !t.term.isRich()
    if (!tools.hidden) for (const button of tools.children) button.setAttribute('aria-pressed', t.term.isActive(button.dataset.tool))
  }
  t.term = MillerCodeEditor.createEditor(body, {
    text: content,
    isMarkdown: isMarkdown(t),
    onChange: () => { notice.textContent = ''; showDirty(t) },
    onSelect: () => { if (t.term?.isRich()) showTools() },
  })
  for (const [tool, label, title] of TOOLS) {
    const button = el('button', `tool-${tool}`, label)
    button.dataset.tool = tool
    button.title = title
    button.setAttribute('aria-label', title)
    button.onmousedown = (e) => e.preventDefault() // 글의 선택 영역을 유지한다
    button.onclick = () => t.term.run(tool)
    tools.append(button)
  }
  const setRich = (value) => {
    notice.textContent = t.term.setRich(value) ? '' : '소스에서만 편집할 수 있는 문서입니다'
    for (const button of modes.children) button.setAttribute('aria-pressed', (button.dataset.mode === 'rich') === t.term.isRich())
    showTools()
  }
  for (const [mode, label] of [['source', '소스'], ['rich', '리치']]) {
    const button = el('button', '', label)
    button.dataset.mode = mode
    button.onclick = () => { setRich(mode === 'rich'); t.term.focus() }
    modes.append(button)
  }
  setRich(rich)
  showBar(t)
  showDirty(t)
  activate(id)
  return id
}

async function saveText() {
  const t = tabs.get(activeId)
  if (t?.saved === undefined) return
  if (!t.file) return openSave(t)
  const save = (force) => millerCode.saveDocument({ file: t.file, content, base: t.saved, force })
  const content = t.term.getText()
  let result = await save(false)
  if (result.conflict) {
    if (!await ask(`‘${t.name}’ 파일이 다른 곳에서 바뀌었습니다`, '덮어쓰면 바뀐 내용이 사라집니다.', '덮어쓰기')) return
    result = await save(true)
  }
  if (result.error) return openSave(t, result.error) // 폴더가 없어졌거나 쓸 수 없으면 다른 곳에 저장한다
  wasSaved(t, content, result)
}

function wasSaved(t, content, { file, name }) {
  Object.assign(t, { file, name, saved: content })
  showTitle(t)
  showDirty(t)
  showBar(t)
  refreshFiles()
}

let saving = null // { t, dir, force }
function openSave(t, error = '') {
  saving = { t, dir: t.folder, force: false }
  $('save-name').value = /\.\w+$/.test(t.name) ? t.name : `${t.name}.md`
  $('save-dir').textContent = $('save-dir').title = saving.dir
  showSaveError(error)
  $('save').showModal()
  $('save-name').focus()
  $('save-name').setSelectionRange(0, $('save-name').value.lastIndexOf('.'))
}

function showSaveError(message, force = false) {
  saving.force = force
  $('save-error').textContent = message
  $('save-ok').textContent = force ? '덮어쓰기' : '확인'
}

$('save-name').oninput = () => showSaveError('')
$('save-pick').onclick = async () => {
  const dir = await millerCode.pickFolder(saving.dir)
  if (!dir || !saving) return
  saving.dir = $('save-dir').textContent = $('save-dir').title = dir
  showSaveError('')
}
$('save-cancel').onclick = () => $('save').close()
$('save').onclose = () => {
  saving = null
  tabs.get(activeId)?.term.focus()
}
$('save-form').onsubmit = async (e) => {
  e.preventDefault()
  const { t, dir, force } = saving
  const content = t.term.getText()
  const result = await millerCode.saveDocument({ dir, name: $('save-name').value, content, base: null, force })
  if (!saving) return
  if (result.conflict) return showSaveError('같은 이름의 파일이 있습니다', true)
  if (result.error) return showSaveError(result.error)
  wasSaved(t, content, result)
  $('save').close()
}

// 고치지 않은 문서는 Claude 등이 파일을 바꾸면 따라간다.
setInterval(async () => {
  for (const t of tabs.values()) {
    if (!t.file || isDirty(t)) continue
    const disk = await millerCode.readDocument(t.file)
    if (disk === null || disk === t.saved || isDirty(t)) continue
    t.saved = disk
    t.term.setText(disk)
    showDirty(t)
  }
}, 3000)
