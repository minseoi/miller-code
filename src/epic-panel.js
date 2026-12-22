// 왼쪽 사이드바: 세션 목록을 에픽별로 묶어 보여 준다. 검색, 필터, 에픽 추가·배정.

let sessionList = { sessions: [], epics: [] }
let epicDraft = null // 이름을 입력 중이면 목록을 다시 그리지 않는다
let menuEpic = null
const NO_EPIC = ''
const savedSet = (key) => new Set(JSON.parse(localStorage.getItem(key) ?? '[]'))
const saveSet = (key, set) => localStorage.setItem(key, JSON.stringify([...set]))
const hiddenEpics = () => savedSet(`hiddenEpics:${currentFolder}`) // 필터에서 끈 에픽
const closedEpics = () => savedSet(`closedEpics:${currentFolder}`) // 접은 에픽
const showDone = () => localStorage.getItem(`showClosedEpics:${currentFolder}`) === '1' // 닫힌 에픽도 보기

function renderSessions() {
  if (epicDraft) return
  const { sessions, epics } = sessionList
  const query = $('epic-search').value.trim().toLowerCase()
  const hidden = hiddenEpics()
  const closed = closedEpics()
  $('epic-filter').classList.toggle('active', hidden.size > 0)

  // 바뀐 게 없으면 DOM을 건드리지 않아 포커스와 스크롤을 유지한다.
  const key = JSON.stringify([sessions, epics, query, [...hidden], [...closed], showDone()])
  if ($('sessions').dataset.key === key) return
  $('sessions').dataset.key = key
  const focused = document.activeElement?.dataset.session ?? document.activeElement?.dataset.epic
  const matches = (text) => !query || text.toLowerCase().includes(query)

  const known = new Set(epics.map((e) => e.id))
  // 열린 에픽 → 닫힌 에픽(보기를 켰을 때) → 에픽 없음
  const ordered = [...epics.filter((e) => !e.closed), ...(showDone() ? epics.filter((e) => e.closed) : []), { id: NO_EPIC, title: '에픽 없음' }]
  const items = ordered.filter((e) => !hidden.has(e.id)).map((epic) => {
    const own = sessions.filter((s) => (known.has(s.epic) ? s.epic : NO_EPIC) === epic.id)
    const shown = matches(epic.title) && epic.id !== NO_EPIC ? own : own.filter((s) => matches(s.title))
    if (query && !shown.length && (epic.id === NO_EPIC || !matches(epic.title))) return null
    return epicGroup(epic, shown, closed.has(epic.id) && !query)
  }).filter(Boolean)
  $('sessions').replaceChildren(...items)
  if (focused) $('sessions').querySelector(`[data-session="${CSS.escape(focused)}"], [data-epic="${CSS.escape(focused)}"]`)?.focus()
}

function epicGroup(epic, sessions, closed) {
  const group = el('li', epic.closed ? 'epic done' : 'epic')
  const head = el('div', 'epic-head')
  const toggle = el('button', 'epic-toggle')
  toggle.dataset.epic = epic.id
  toggle.setAttribute('aria-expanded', !closed)
  toggle.append(el('span', 'epic-title', epic.title), el('span', 'epic-count', String(sessions.length)))
  if (epic.closed) toggle.append(el('span', 'epic-state', '닫힘'))
  toggle.onclick = () => {
    const set = closedEpics()
    if (!set.delete(epic.id)) set.add(epic.id)
    saveSet(`closedEpics:${currentFolder}`, set)
    renderSessions()
  }
  head.append(toggle)
  if (epic.id !== NO_EPIC) {
    toggle.title = epic.title
    toggle.oncontextmenu = (e) => openMenu(e, $('epic-menu'), () => {
      menuEpic = epic
      $('epic-state').textContent = epic.closed ? '다시 열기' : '에픽 닫기'
      $('epic-new-session').hidden = !!epic.closed
    })
    const doc = iconButton('안내 문서', '<path d="M4 1.5h5.5L12.5 4.5v10h-8.5z"/><path d="M9.5 1.5v3h3M6 8h4.5M6 10.5h4.5"/>')
    doc.onclick = () => openEpicDoc(epic.id)
    head.append(doc)
  }
  // 이 에픽에 배정된 새 Claude 세션을 연다. '에픽 없음'에서는 배정 없이 연다.
  if (!epic.closed) {
    const add = iconButton(epic.id === NO_EPIC ? '새 Claude 세션' : '이 에픽에서 새 Claude 세션', '<path d="M8 3v10M3 8h10"/>')
    add.classList.add('epic-add')
    add.onclick = () => newClaude(epic.id || undefined)
    head.append(add)
  }
  // 세션을 끌어다 놓으면 이 에픽에 넣는다.
  head.ondragover = (e) => { if (e.dataTransfer.types.includes('miller/session')) { e.preventDefault(); head.classList.add('drop') } }
  head.ondragleave = () => head.classList.remove('drop')
  head.ondrop = (e) => { head.classList.remove('drop'); assignEpic(e.dataTransfer.getData('miller/session'), epic.id) }
  const list = el('ul')
  list.hidden = closed
  list.append(...sessions.map(sessionItem))
  group.append(head, list)
  return group
}

const iconButton = (label, path) => {
  const button = el('button', 'icon')
  button.title = label
  button.setAttribute('aria-label', label)
  button.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">${path}</svg>`
  return button
}

function openMenu(e, menu, before) {
  e.preventDefault()
  before()
  menu.style.left = `${Math.min(e.clientX, innerWidth - 180)}px`
  menu.style.top = `${Math.min(e.clientY, innerHeight - menu.offsetHeight - 8)}px`
  menu.showPopover()
}

// 세션 메뉴(햄버거·우클릭): 이름 변경, 닫기, 에픽 변경
let menuSession = null
const sessionTabs = (id) => [...tabs].filter(([, t]) => t.session === id).map(([tabId]) => tabId)
function sessionMenu(session) {
  menuSession = session
  $('session-close').disabled = !sessionTabs(session.id).length // 탭에 열려 있을 때만 닫을 수 있다
}
$('session-rename').onclick = () => {
  $('session-menu').hidePopover()
  const session = menuSession
  const button = $('sessions').querySelector(`[data-session="${CSS.escape(session.id)}"]`)
  if (!button) return
  const item = button.parentElement
  item.hidden = true
  epicNameInput({
    label: '세션 이름',
    value: session.title,
    place: (row) => item.after(row),
    restore: () => { item.hidden = false },
    submit: (name) => millerCode.renameSessionById(session.id, name),
  })
}
$('session-close').onclick = async () => {
  $('session-menu').hidePopover()
  for (const id of sessionTabs(menuSession.id)) await confirmClose(id)
}
$('session-epic').onclick = () => {
  $('session-menu').hidePopover()
  $('epic-pick-search').value = ''
  renderEpicPick()
  $('epic-pick').showModal()
}
function renderEpicPick() {
  const query = $('epic-pick-search').value.trim().toLowerCase()
  const current = menuSession.epic ?? NO_EPIC
  // 닫힌 에픽에는 새로 넣지 않는다. 지금 들어 있는 에픽이면 표시만 한다.
  $('epic-pick-list').replaceChildren(...[...sessionList.epics, { id: NO_EPIC, title: '에픽 없음' }]
    .filter((epic) => (!epic.closed || epic.id === current) && epic.title.toLowerCase().includes(query))
    .map((epic) => {
      const button = el('button', '', epic.title)
      button.setAttribute('role', 'option')
      button.setAttribute('aria-selected', epic.id === current)
      button.onclick = () => { $('epic-pick').close(); assignEpic(menuSession.id, epic.id) }
      const item = el('li')
      item.append(button)
      return item
    }))
}
$('epic-pick-search').oninput = renderEpicPick
$('epic-pick-search').onkeydown = (e) => {
  if (e.isComposing) return
  if (e.key === 'Enter') { e.preventDefault(); $('epic-pick-list').querySelector('button')?.click() }
  if (e.key === 'ArrowDown') { e.preventDefault(); $('epic-pick-list').querySelector('button')?.focus() }
}
$('epic-pick-list').onkeydown = (e) => {
  const step = { ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' }[e.key]
  if (!step) return
  e.preventDefault();
  (e.target.parentElement[step]?.querySelector('button') ?? (e.key === 'ArrowUp' ? $('epic-pick-search') : null))?.focus()
}
$('epic-pick').onclick = (e) => { if (e.target === $('epic-pick')) $('epic-pick').close() } // 바깥 클릭

async function assignEpic(session, epic) {
  if (!session) return
  await millerCode.epics('assign', session, epic || null)
  refreshSessions()
}

async function openEpicDoc(id) {
  const file = await millerCode.epics('doc', id)
  if (!file) return
  const open = [...tabs].find(([, t]) => t.file === file)
  if (open) return activate(open[0])
  const content = (await millerCode.readDocument(file)) ?? ''
  newText({ name: file.slice(file.lastIndexOf('/') + 1), file, content, saved: content })
}

// 목록 안에서 에픽 이름을 받는다. place가 입력칸을 놓고, submit이 오류 문구를 돌려주면 그대로 둔다.
function epicNameInput({ place, value = '', label, submit, restore }) {
  if (epicDraft) return
  const input = el('input', 'epic-name')
  input.value = value
  input.maxLength = 80
  input.setAttribute('aria-label', label)
  const error = el('p')
  error.setAttribute('role', 'alert')
  const row = epicDraft = el('div', 'epic-draft')
  row.append(input, error)
  let busy = false
  const close = () => {
    if (epicDraft !== row) return
    epicDraft = null
    row.remove()
    restore?.()
    $('sessions').dataset.key = ''
    refreshSessions()
  }
  const finish = async (leaving) => {
    const name = input.value.trim()
    if (busy || epicDraft !== row) return
    if (!name || name === value) return close()
    busy = true
    const message = await submit(name).then(() => '', (err) => err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    busy = false
    if (message && !leaving) return void (error.textContent = message)
    close()
  }
  input.oninput = () => { error.textContent = '' }
  input.onblur = () => finish(true)
  input.onkeydown = (e) => {
    if (e.isComposing) return // 한글 조합 중의 Enter는 글자 확정용
    if (e.key === 'Enter') finish(false)
    else if (e.key === 'Escape') close()
  }
  place(row)
  input.select()
  input.focus()
}

$('add-epic').onclick = () => epicNameInput({
  label: '새 에픽 이름',
  place: (row) => $('sessions').prepend(row),
  submit: (name) => millerCode.epics('add', name),
})
$('epic-search').oninput = renderSessions
$('epic-filter').onclick = () => {
  const hidden = hiddenEpics()
  $('epic-filter-menu').replaceChildren(...[...sessionList.epics, { id: NO_EPIC, title: '에픽 없음' }].map((epic) => {
    const label = el('label')
    const box = el('input')
    box.type = 'checkbox'
    box.checked = !hidden.has(epic.id)
    box.onchange = () => {
      const set = hiddenEpics()
      if (box.checked) set.delete(epic.id)
      else set.add(epic.id)
      saveSet(`hiddenEpics:${currentFolder}`, set)
      renderSessions()
    }
    label.append(box, el('span', '', epic.title))
    if (epic.closed) label.classList.add('done')
    return label
  }), el('hr'), (() => {
    const label = el('label')
    const box = el('input')
    box.type = 'checkbox'
    box.checked = showDone()
    box.onchange = () => {
      localStorage.setItem(`showClosedEpics:${currentFolder}`, box.checked ? '1' : '0')
      renderSessions()
    }
    label.append(box, el('span', '', '닫힌 에픽 보기'))
    return label
  })())
}
$('epic-state').onclick = async () => {
  $('epic-menu').hidePopover()
  await millerCode.epics('close', menuEpic.id, !menuEpic.closed)
  refreshSessions()
}
$('epic-doc').onclick = () => { $('epic-menu').hidePopover(); openEpicDoc(menuEpic.id) }
$('epic-new-session').onclick = () => { $('epic-menu').hidePopover(); newClaude(menuEpic.id) }
$('epic-rename').onclick = () => {
  $('epic-menu').hidePopover()
  const epic = menuEpic
  const head = $('sessions').querySelector(`[data-epic="${CSS.escape(epic.id)}"]`)?.parentElement
  if (!head) return
  head.hidden = true
  epicNameInput({
    label: '에픽 이름',
    value: epic.title,
    place: (row) => head.after(row),
    restore: () => { head.hidden = false },
    submit: async (name) => {
      const file = await millerCode.epics('doc', epic.id)
      await millerCode.epics('rename', epic.id, name)
      // 열려 있는 안내 문서 탭도 새 파일을 가리키게 한다.
      const open = [...tabs.values()].find((t) => t.file === file)
      if (open) {
        open.file = await millerCode.epics('doc', epic.id)
        open.name = open.file.slice(open.file.lastIndexOf('/') + 1)
        showTitle(open)
      }
    },
  })
}
$('epic-remove').onclick = async () => {
  $('epic-menu').hidePopover()
  const epic = menuEpic
  if (!await ask(`‘${epic.title}’ 에픽을 삭제할까요?`, '안내 문서도 삭제됩니다. 세션은 에픽 없음으로 옮겨집니다.', '삭제')) return
  await millerCode.epics('remove', epic.id)
  refreshSessions()
}
