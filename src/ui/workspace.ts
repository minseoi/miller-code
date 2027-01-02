// 작업 공간 모델: 열린 폴더, 탭(터미널·텍스트), 플로팅 창.
// 탭 줄과 창 틀은 React가 그리고, 터미널(xterm)과 편집기는 탭마다 만든 칸(pane)에 직접 붙인다.
import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { TERMINAL_THEME } from '../../shared/board'
import { api, apiIn, isRemote, setCurrentSpace } from './api'
import { ask, choose, openRunners, openSave } from './dialogs'
import { onDropSpace, refreshSessions, showSessions, refreshSpaces } from './left/store'
import { refreshFiles, refreshGit } from './right/RightSidebar'

declare const Terminal: any
declare const FitAddon: any
declare const SerializeAddon: any
declare const MillerCodeEditor: any

// ── 바뀌면 다시 그리기 ──

const listeners = new Set<() => void>()
let version = 0
export const changed = () => { version++; for (const fn of listeners) fn() }
// DOM이 바로 필요할 때(스크롤, 포커스) 쓴다.
const render = () => flushSync(changed)
export const useWorkspace = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn) } }, () => version)

// ── 탭 ──

export type Area = 'main' | 'float'
export type TabId = number | string
export type Tab = {
  area: Area
  folder: string
  kind: string
  name: string
  session: string | null
  sessionTitle: string | null
  pending?: string // 이름을 바꾸는 동안 보여 줄 이름
  command?: string
  content?: string | null // 저장해 둔 터미널 내용. 출력이 오면 다음 저장 때 다시 만든다
  term: any // xterm 또는 편집기
  fit?: any
  serialize?: any
  file?: string | null // 텍스트 탭
  saved?: string
  dirty?: boolean
  pane: HTMLDivElement
  wanted?: Size // 이 창에 맞는 터미널 크기
  pty?: Size // 터미널의 실제 크기. 다른 기기가 마지막으로 입력했으면 그 기기의 크기다
  url?: string // 웹 탭: 지금 주소
  mobile?: boolean // 웹 탭: 휴대폰처럼 보기
  loadError?: string // 웹 탭: 페이지를 못 열었을 때
}
type Size = { cols: number; rows: number }
export const tabs = new Map<TabId, Tab>()
export const areas: Record<Area, { active: TabId | null }> = { main: { active: null }, float: { active: null } }
let active: TabId | null = null // 두 영역을 통틀어 마지막으로 쓴 탭
export const activeId = () => active
export const focusTerminal = () => { if (active !== null) tabs.get(active)?.term.focus() }
export let renaming: TabId | null = null
const tabCounts: Record<string, number> = {}

// Claude가 돌고 있는 탭은 사이드바와 같은 세션 제목을, 아니면 탭 자체 이름을 보여준다.
export const tabTitle = (t: Tab) => t.pending ?? t.sessionTitle ?? t.name

function numberedName(kind: string, name?: string) {
  if (!name) return `${kind} ${tabCounts[kind] = (tabCounts[kind] ?? 0) + 1}`
  const [, number] = name.match(new RegExp(`^${kind} (\\d+)$`)) ?? [] // 새 탭 번호가 겹치지 않게 이어서 센다
  tabCounts[kind] = Math.max(tabCounts[kind] ?? 0, Number(number ?? 0))
  return name
}

export const panes = (area: Area) => document.getElementById(area === 'main' ? 'terminals' : 'float-terminals')!

function addTab(id: TabId, options: Omit<Tab, 'pane' | 'session' | 'sessionTitle'>) {
  const pane = document.createElement('div')
  pane.className = 'pane'
  panes(options.area).append(pane)
  pane.addEventListener('focusin', () => { active = id })
  const t: Tab = { ...options, session: null, sessionTitle: null, pane }
  tabs.set(id, t)
  changed()
  return t
}

// name, content, cols, resume, cwd, attach는 저장된 탭을 되살릴 때만 넘어온다.
// attach는 앱을 다시 켜기 전부터 터미널 호스트에서 돌고 있는 터미널이다. 끝났으면 나머지 내용대로 새로 연다.
// background면 탭만 붙이고 지금 보던 탭은 그대로 둔다(다른 기기가 연 터미널).
// claude면 Claude 세션이다. 원격 공간에서는 호스트의 Claude 프로그램으로 켠다(command 대신).
type NewTab = { area?: Area; kind?: string; command?: string; folder?: string; name?: string; content?: string; cols?: number; resume?: string; cwd?: string; epic?: string; attach?: TabId; background?: boolean; claude?: boolean; runner?: string }
export async function newTab({ area = 'main', kind = '터미널', command, folder = currentFolder!, name, content, cols, resume, cwd, epic, attach, background, claude, runner }: NewTab = {}) {
  if (!floatEnabled()) area = 'main' // 플로팅에 있던 탭도 메인에서 되살린다
  const term = new Terminal({
    cols: cols ?? 80,
    fontFamily: '"MesloLGS NF", Menlo, Consolas, monospace', // 셸 테마(powerlevel10k)의 아이콘은 Nerd Font에만 있다
    fontSize: 13,
    cursorBlink: true,
    scrollback: 10000,
    theme: TERMINAL_THEME,
  })
  // 원격 공간에 붙은 이 컴퓨터의 터미널(복사본 폴더에서 도는 것)은 번호가 숫자다. 그 밖의 원격 터미널은 'miller://…#번호'.
  const remote = isRemote(folder) && typeof attach !== 'number'
  // 원격 터미널은 만든 뒤 붙어서(구독) 화면과 출력을 받는다.
  if (remote && attach === undefined) {
    const on = apiIn(folder)
    attach = claude ? await (resume ? on.openSession(resume) : on.newSession(epic, runner)) : await on.createTerminal({ command, cwd, epic, kind })
    if (tabs.has(attach!)) { // 이미 탭에 열린 세션
      term.dispose()
      activate(attach!)
      return attach!
    }
  }
  if (attach !== undefined) attaching.add(attach)
  const replay: { data: string; cols?: number; rows?: number } | null = attach === undefined ? null : await api.attachTerminal(attach)
  let id: TabId
  if (replay) {
    id = attach!
    if (replay.cols && replay.rows) term.resize(replay.cols, replay.rows)
    term.write(replay.data) // 탭을 등록하기 전에 온 출력은 early에 모았다가 이 뒤에 잇는다
  } else {
    if (attach !== undefined) attaching.delete(attach)
    if (remote) throw new Error('원격 터미널에 붙지 못했습니다')
    // 저장할 때의 폭으로 먼저 써야 줄바꿈이 맞는다. 화면 폭에는 아래 fit이 다시 맞춘다.
    if (content) await new Promise((done) => term.write(`${content}\x1b[0m\r\n\x1b[2m── 이전 터미널 내용 ──\x1b[0m\r\n`, done))
    id = await apiIn(folder).createTerminal({ command, resume, cwd: cwd ?? folder, epic, kind })
  }
  const fit = new FitAddon.FitAddon()
  term.loadAddon(fit)
  const serialize = new SerializeAddon.SerializeAddon()
  term.loadAddon(serialize)
  term.onData((data: string) => api.write(id, data))
  // 원격 터미널의 Claude는 그 컴퓨터의 클립보드를 읽는다. 붙여 넣는 이미지는 그 컴퓨터로 올리고 경로를 붙인다.
  if (remote) term.attachCustomKeyEventHandler((e: KeyboardEvent) => {
    if (e.type !== 'keydown' || e.key.toLowerCase() !== 'v' || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return true
    e.preventDefault()
    pasteRemote(id, folder, term)
    return false
  })
  const t = addTab(id, { area, folder, kind, name: numberedName(kind, name), command, content: null, term, fit, serialize })
  if (replay?.cols && replay.rows) t.pty = { cols: replay.cols, rows: replay.rows }
  attaching.delete(id)
  for (const data of early.get(id) ?? []) term.write(data)
  early.delete(id)
  if (!background) activate(id)
  term.open(t.pane)
  fitTab(id)
  if (!background) term.focus()
  return id
}

// 원격 공간의 복사본 폴더에서 이 컴퓨터의 터미널을 연다. 앱을 이 컴퓨터에서 띄워 볼 때 쓴다.
export async function openMirrorTerminal(folder: string) {
  const id: number = await api.mirrorTerminal(folder)
  return newTab({ folder, kind: '로컬 터미널', attach: id })
}

// 창에 맞는 크기를 알린다. 터미널을 마지막으로 입력한 기기가 이 창이면 그 크기로 바뀌고(terminal:resize 알림),
// 다른 기기면 그 기기의 크기로 보인다. 그때는 '내 화면 크기로 복원'을 묻는다(SizeNotice).
export function fitTab(id: TabId) {
  const t = tabs.get(id)
  if (!t?.fit || !t.term.element) return
  const dims = t.fit.proposeDimensions()
  if (!dims?.cols || !dims.rows) return
  t.wanted = { cols: dims.cols, rows: dims.rows }
  if (!t.pty) t.term.resize(dims.cols, dims.rows) // 처음 크기를 받기 전에는 창에 맞춰 둔다
  api.resize(id, dims.cols, dims.rows)
  changed()
}
export const sizeDiffers = (t: Tab) => !!t.pty && !!t.wanted && (t.pty.cols !== t.wanted.cols || t.pty.rows !== t.wanted.rows)
export const claimSize = (id: TabId) => api.claimTerminal(id)

api.onResize((id: TabId, cols: number, rows: number) => {
  const t = tabs.get(id)
  if (!t) return
  t.pty = { cols, rows }
  if (t.term.cols !== cols || t.term.rows !== rows) t.term.resize(cols, rows)
  changed()
})

const claudeProgram = () => localStorage.getItem('claudeProgram') || 'claude'
// 원격 공간(서버)에 연결된 다른 컴퓨터(실행 위치)가 있으면 어디서 돌릴지 먼저 묻는다.
export async function newClaude(epic?: string, resume?: string) {
  let runner: string | undefined
  if (!resume && currentFolder && isRemote(currentFolder)) {
    const folder = currentFolder
    const list: { self: string; runners: { host: string; name: string; dir: string | null; status: string }[] } | null = await apiIn(folder).runners('list').catch(() => null)
    const linked = list?.runners.filter((r) => r.dir) ?? []
    if (list && linked.length) {
      const picked = await choose('어디서 실행할까요?', [
        { value: '', label: list.self, detail: '기본' },
        ...linked.map((r) => ({ value: r.host, label: r.name, detail: r.status === 'connected' ? r.dir! : '연결 안 됨' })),
      ], { label: '실행 위치 설정…', run: () => openRunners(folder) })
      if (picked === null) return
      runner = picked || undefined
    }
  }
  const program = claudeProgram()
  // Claude가 세션을 등록하는 데 1~2초 걸리니, 5초 주기를 기다리지 않고 목록을 한 번 더 읽는다.
  setTimeout(refreshSessions, 2000)
  return newTab({ kind: 'Claude', epic, resume, runner, claude: true, command: /claude/i.test(program) ? `${program} --dangerously-skip-permissions` : program })
}

async function pasteRemote(id: TabId, folder: string, term: any) {
  const { image, text } = await api.readClipboard()
  if (!image) return text && term.paste(text)
  try {
    const file: string = await apiIn(folder).uploadFile(image, 'png')
    term.paste(`${/\s/.test(file) ? `'${file}'` : file} `)
  } catch (err) {
    console.error(err)
  }
}

// 붙는 중인 터미널(attach)의 출력. 탭을 등록하기 전에 오면 모았다가 등록하며 잇는다.
const attaching = new Set<TabId>()
const early = new Map<TabId, string[]>()

export function activate(id: TabId) {
  const current = tabs.get(id)
  if (!current) return
  // 최대화된 플로팅 창에 가려 메인 탭이 바뀐 걸 볼 수 없으면 비켜 준다.
  if (current.area === 'main' && float.open && float.maximized) minimizeFloat()
  active = areas[current.area].active = id
  for (const [key, t] of tabs) {
    if (t.area === current.area) t.pane.classList.toggle('active', key === id)
  }
  render()
  document.querySelector(`.tab[data-tab="${CSS.escape(String(id))}"]`)?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  if (!current.term?.element) return
  fitTab(id)
  current.term.focus()
}

export function renameTab(id: TabId | null) {
  const t = id === null ? null : tabs.get(id)
  if (!t || renaming !== null) return
  renaming = id
  render()
}

export async function finishRename(id: TabId, name: string | null) {
  renaming = null
  const t = tabs.get(id)
  if (!t || !name || name === tabTitle(t)) return render()
  t.pending = name // 저장을 기다리는 동안 옛 이름이 보이지 않게 한다
  render()
  try {
    if (!await apiIn(t.folder).renameSession(id, name)) t.name = name
  } catch (err) {
    console.error(err)
  }
  await refreshSessions()
  delete t.pending
  changed()
}

export function removeTab(id: TabId) {
  const t = tabs.get(id)
  if (!t) return
  const area = areas[t.area]
  const ids = [...tabs.keys()].filter((key) => tabs.get(key)!.area === t.area && tabs.get(key)!.folder === t.folder)
  const index = ids.indexOf(id)
  t.term.dispose()
  t.pane.remove()
  tabs.delete(id)
  const confirm = document.getElementById('confirm') as HTMLDialogElement | null
  if (closingId === id && confirm?.open) confirm.close('cancel')
  if (renaming === id) renaming = null
  changed()
  if (area.active !== id) return
  area.active = null
  const next = ids[index + 1] ?? ids[index - 1]
  if (next !== undefined) return activate(next)
  if (t.area === 'float') return minimizeFloat()
  active = float.open ? areas.float.active : null
  changed()
}

let closingId: TabId | null = null
export async function confirmClose(id: TabId | null) {
  const t = id === null ? null : tabs.get(id)
  if (!t || document.querySelector('dialog[open]')) return
  if (isWeb(t)) return removeTab(id!)
  const text = t.saved !== undefined
  closingId = id
  const ok = (text && !isDirty(t)) || await ask(`‘${tabTitle(t)}’ 탭을 닫을까요?`, text ? '저장하지 않은 내용이 사라집니다.' : '이 터미널에서 실행 중인 작업이 종료됩니다.', '닫기')
  closingId = null
  if (!ok) return
  if (!text) api.kill(id)
  removeTab(id!)
}

api.onData((id: TabId, data: string) => {
  const t = tabs.get(id)
  if (!t) {
    if (attaching.has(id)) early.set(id, [...early.get(id) ?? [], data])
    return
  }
  t.term.write(data, () => { t.content = null })
})
// 호스트와 다시 연결되면 원격 터미널의 화면을 새로 받는다.
api.onReplay((id: TabId, replay: { data: string; cols: number; rows: number }) => {
  const t = tabs.get(id)
  if (!t) return
  t.term.reset()
  t.pty = { cols: replay.cols, rows: replay.rows }
  t.term.resize(replay.cols, replay.rows)
  t.term.write(replay.data)
  fitTab(id)
})
api.onExit(removeTab)
// 다른 기기(휴대폰, 다른 컴퓨터)가 이 컴퓨터의 작업 공간에 연 터미널. 이미 연 공간이면 탭으로 붙인다.
// 아직 열지 않은 공간이면 열 때 붙는다(loadTabs).
api.onCreated((id: TabId, meta: { space?: string; kind?: string }) => {
  if (tabs.has(id) || attaching.has(id) || !meta.space || !restoredFolders.has(meta.space)) return
  newTab({ folder: meta.space, kind: meta.kind ?? '터미널', attach: id, background: true }).then(() => setTimeout(refreshSessions, 2000), console.error)
})

// ── 텍스트 탭: 마크다운 편집과 저장. 저장하지 않은 글도 탭과 함께 되살린다. ──

export const isDirty = (t: Tab) => t.saved !== undefined && t.term.getText() !== t.saved
export const isMarkdown = (t: Tab) => !t.file || /\.(md|markdown)$/i.test(t.name)
// 파일 이름이나 저장 상태가 바뀌면 부른다.
export const retitle = (t: Tab) => { t.dirty = isDirty(t); changed() }

// content, name, file, saved, rich는 저장된 탭을 되살릴 때만 넘어온다.
type NewText = { folder?: string; name?: string; content?: string; file?: string | null; saved?: string; rich?: boolean }
export function newText({ folder = currentFolder!, name, content = '', file = null, saved = '', rich = false }: NewText = {}) {
  const id = `text-${crypto.randomUUID()}`
  const t = addTab(id, { area: 'main', folder, kind: '텍스트', name: numberedName('텍스트', name), file, saved, term: null })
  t.pane.classList.add('text')
  const bar = document.createElement('div') // 도구 막대는 React가 그린다(TextBar)
  bar.className = 'text-bar'
  const body = document.createElement('div')
  body.className = 'text-body'
  t.pane.append(bar, body)
  t.term = MillerCodeEditor.createEditor(body, {
    text: content,
    isMarkdown: isMarkdown(t),
    onChange: () => { textNotice.delete(id); retitle(t) },
    onSelect: () => { if (t.term?.isRich()) changed() },
  })
  setRich(id, rich)
  t.dirty = isDirty(t)
  activate(id)
  return id
}

// ── 웹 탭 ──
// <webview>로 띄운다. 페이지는 이 앱과 다른 저장소(partition)에서 샌드박스로 돌고, 앱의 api에 닿지 않는다(main.js가 막는다).
export const WEB_KIND = '웹'
export const isWeb = (t: Tab) => t.kind === WEB_KIND
// 'localhost:8099'처럼 적어도 열리게 맞춘다. 로컬 주소는 http, 그 밖은 https.
export function webAddress(input: string) {
  const text = input.trim()
  if (/^https?:\/\//i.test(text)) return text
  return `${/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(text) ? 'http' : 'https'}://${text}`
}
type NewWeb = { folder?: string; name?: string; url?: string; mobile?: boolean; area?: Area }
export function newWeb({ folder = currentFolder!, name, url = 'http://localhost:8099', mobile = false, area = 'main' }: NewWeb = {}) {
  const id = `web-${crypto.randomUUID()}`
  const t = addTab(id, { area, folder, kind: WEB_KIND, name: numberedName(WEB_KIND, name), url: webAddress(url), mobile, term: null })
  t.pane.classList.add('web')
  const bar = document.createElement('div') // 주소창은 React가 그린다(WebBars)
  bar.className = 'web-bar'
  const body = document.createElement('div')
  body.className = 'web-body'
  const view = document.createElement('webview') as any
  view.setAttribute('partition', 'persist:web-tab')
  view.setAttribute('src', t.url!)
  body.append(view)
  t.pane.append(bar, body)
  const moved = (e: any) => { if (e.isMainFrame !== false) { t.url = e.url; delete t.loadError; changed() } }
  view.addEventListener('did-navigate', moved)
  view.addEventListener('did-navigate-in-page', moved)
  view.addEventListener('did-fail-load', (e: any) => {
    if (!e.isMainFrame || e.errorCode === -3) return // -3: 다른 주소로 옮기느라 멈춘 것
    t.loadError = `${e.validatedURL}을(를) 열지 못했습니다 (${e.errorDescription || e.errorCode}). 개발 서버가 켜져 있는지 확인하세요.`
    changed()
  })
  view.addEventListener('dom-ready', () => { if (t.mobile) setWebMobile(id, true) }, { once: true })
  t.term = { view, focus: () => view.focus(), dispose: () => view.remove() }
  body.classList.toggle('mobile', mobile)
  activate(id)
  return id
}
// Claude가 터미널에서 웹 탭을 열어 달라고 했다. 그 터미널이 든 작업 공간에 연다. 그 터미널을 이 창에서 안 보고 있으면 지금 공간에 연다.
api.onWebOpen((terminal: TabId, { url, mobile }: { url: string; mobile: boolean }) => {
  const owner = tabs.get(terminal)
  const space = owner?.folder ?? currentFolder
  if (!space) return
  const href = (u?: string) => { try { return new URL(webAddress(u ?? '')).href } catch { return u } } // 'localhost:8099'와 '…:8099/'를 같게 본다
  const same = [...tabs].find(([, t]) => isWeb(t) && t.folder === space && href(t.url) === href(url))
  if (same) { // 같은 주소가 이미 열려 있으면 그 탭을 새로 불러 앞으로
    if (space === currentFolder) activate(same[0])
    if (same[1].mobile !== mobile) setWebMobile(same[0], mobile)
    else same[1].term.view.reload()
    return
  }
  if (space !== currentFolder) return void newWebLater.push({ folder: space, url, mobile })
  newWeb({ folder: space, url, mobile })
})
// 다른 공간을 보고 있을 때 온 요청은 그 공간을 열 때 연다.
const newWebLater: NewWeb[] = []
export function openWebLater(dir: string) {
  for (const request of newWebLater.filter((r) => r.folder === dir)) newWeb(request)
  newWebLater.splice(0, newWebLater.length, ...newWebLater.filter((r) => r.folder !== dir))
}

export function setWebMobile(id: TabId, on: boolean) {
  const t = tabs.get(id)
  if (!t || !isWeb(t)) return
  t.mobile = on
  t.pane.querySelector('.web-body')!.classList.toggle('mobile', on)
  changed()
  api.webMobile(t.term.view.getWebContentsId(), on, t.term.view.clientHeight).then(() => t.term.view.reload()).catch(console.error)
}
export function goWeb(id: TabId, input: string) {
  const t = tabs.get(id)
  if (!t || !isWeb(t) || !input.trim()) return
  t.url = webAddress(input)
  delete t.loadError
  t.term.view.loadURL(t.url).catch(() => {}) // 실패는 did-fail-load가 알린다
  changed()
}

export const textNotice = new Map<TabId, string>()
export function setRich(id: TabId, value: boolean) {
  const t = tabs.get(id)!
  if (t.term.setRich(value)) textNotice.delete(id)
  else textNotice.set(id, '소스에서만 편집할 수 있는 문서입니다')
  changed()
}

export function wasSaved(t: Tab, content: string, { file, name }: { file: string; name: string }) {
  Object.assign(t, { file, name, saved: content })
  retitle(t)
  refreshFiles()
}

export async function saveText() {
  const t = active === null ? undefined : tabs.get(active)
  if (t?.saved === undefined) return
  if (!t.file) return openSave(t)
  const content: string = t.term.getText()
  const save = (force: boolean) => apiIn(t.folder).saveDocument({ file: t.file, content, base: t.saved, force })
  let result = await save(false)
  if (result.conflict) {
    if (!await ask(`‘${t.name}’ 파일이 다른 곳에서 바뀌었습니다`, '덮어쓰면 바뀐 내용이 사라집니다.', '덮어쓰기')) return
    result = await save(true)
  }
  if (result.error) return openSave(t, result.error) // 폴더가 없어졌거나 쓸 수 없으면 다른 곳에 저장한다
  wasSaved(t, content, result)
}

// 고치지 않은 문서는 Claude 등이 파일을 바꾸면 따라간다.
setInterval(async () => {
  for (const t of tabs.values()) {
    if (!t.file || isDirty(t)) continue
    const disk = await apiIn(t.folder).readDocument(t.file)
    if (disk === null || disk === t.saved || isDirty(t)) continue
    t.saved = disk
    t.term.setText(disk)
    retitle(t)
  }
}, 3000)

// ── 플로팅 워크스페이스: 숨겨도 터미널은 계속 돌아간다 ──

export const FLOAT_MIN = { width: 360, height: 220 }
type Rect = { x: number; y: number; width: number; height: number }
export const float = {
  open: false,
  maximized: localStorage.getItem('floatMaximized') === '1',
  rect: JSON.parse(localStorage.getItem('floatRect') ?? 'null') as Rect | null,
}
export const floatEnabled = () => localStorage.getItem('floatEnabled') === '1'
export const floatOpen = () => float.open

// 움직일 수 있는 범위: 창 제목 줄 아래부터 하단바 위까지
export function floatBounds() {
  const top = document.querySelector<HTMLElement>('#main header')?.offsetHeight || 36
  return { top, width: innerWidth, height: innerHeight - top - (document.querySelector<HTMLElement>('footer')?.offsetHeight || 26) }
}

// 크기를 창 안으로 맞춰 #float에 바로 적는다. 끄는 동안 매번 다시 그리지 않으려고 React를 거치지 않는다.
export function layoutFloat(): Rect {
  const bounds = floatBounds()
  float.rect ??= { x: innerWidth - 740, y: bounds.top + bounds.height - 480, width: 720, height: 420 }
  const width = Math.min(Math.max(float.rect.width, FLOAT_MIN.width), bounds.width)
  const height = Math.min(Math.max(float.rect.height, FLOAT_MIN.height), bounds.height)
  const shown = float.maximized ? { x: 0, y: bounds.top, width: bounds.width, height: bounds.height } : {
    x: Math.min(Math.max(float.rect.x, 0), bounds.width - width),
    y: Math.min(Math.max(float.rect.y, bounds.top), bounds.top + bounds.height - height),
    width,
    height,
  }
  const box = document.getElementById('float')
  if (box) Object.assign(box.style, { left: `${shown.x}px`, top: `${shown.y}px`, width: `${shown.width}px`, height: `${shown.height}px` })
  return shown
}
addEventListener('resize', () => layoutFloat())

export function openFloat() {
  layoutFloat()
  float.open = true
  render()
  if (areas.float.active !== null) activate(areas.float.active)
  else newTab({ area: 'float' })
}

export function minimizeFloat() {
  float.open = false
  active = areas.main.active
  render()
  focusTerminal()
}

export function maximizeFloat(maximized: boolean) {
  float.maximized = maximized
  localStorage.setItem('floatMaximized', maximized ? '1' : '')
  render()
  layoutFloat()
}

// 끄면 플로팅에 있던 탭은 실행 중인 채로 메인으로 옮긴다.
export function enableFloat(enabled: boolean) {
  localStorage.setItem('floatEnabled', enabled ? '1' : '')
  if (enabled) return changed()
  const moved = [...tabs].filter(([, t]) => t.area === 'float')
  for (const [id, t] of moved) {
    t.area = 'main'
    t.pane.classList.remove('active')
    panes('main').append(t.pane)
    tabs.delete(id) // 저장 순서를 화면의 탭 순서와 맞춘다
    tabs.set(id, t)
  }
  areas.float.active = null
  areas.main.active ??= moved[0]?.[0] ?? null
  minimizeFloat()
  if (areas.main.active !== null) activate(areas.main.active)
}

// ── 작업 폴더 ──

type Folder = { path: string; name: string; host?: string }
let currentFolder: string | null = null
export const folder = () => currentFolder
const restoredFolders = new Set<string>() // 복원이 끝나 저장해도 되는 폴더
const folderActive = new Map<string, { main: TabId | null; float: TabId | null; floatOpen: boolean }>() // 다른 공간으로 옮길 때 보던 탭
const activeOf = (dir: string, area: Area) => (dir === currentFolder ? areas[area].active : folderActive.get(dir)?.[area])
export const recentFolders = (): Folder[] => JSON.parse(localStorage.getItem('recentFolders') ?? '[]')
export const spaces = (): Folder[] => JSON.parse(localStorage.getItem('spaces') ?? '[]')

// 작업 공간을 바꿔도 열린 터미널은 뒤에서 계속 돈다. 탭 줄에는 지금 공간의 탭만 보인다.
export async function openFolder(recent?: Folder) {
  let opened: Folder | null
  try {
    opened = await api.openFolder(recent?.path)
  } catch (err) {
    console.error(err)
    return false
  }
  if (!opened) return true
  if (!spaces().some((s) => s.path === opened.path)) localStorage.setItem('spaces', JSON.stringify([...spaces(), opened]))
  if (currentFolder) {
    folderActive.set(currentFolder, { main: areas.main.active, float: areas.float.active, floatOpen: float.open })
    if (float.open) minimizeFloat()
    areas.main.active = areas.float.active = null
    for (const t of tabs.values()) t.pane.classList.remove('active')
  }
  localStorage.setItem('recentFolders', JSON.stringify([opened, ...recentFolders().filter((f) => f.path !== opened.path)].slice(0, 8)))
  document.title = `${opened.name} — Miller Code`
  currentFolder = opened.path
  setCurrentSpace(currentFolder)
  render()
  showSessions()
  refreshSpaces()
  refreshGit()
  refreshFiles()
  await restoreTabs(opened.path)
  openWebLater(opened.path)
  return true
}

async function restoreTabs(dir: string) {
  if (restoredFolders.has(dir)) {
    const last = folderActive.get(dir)
    const main = last?.main != null && tabs.has(last.main) ? last.main : [...tabs].find(([, t]) => t.folder === dir && t.area === 'main')?.[0]
    if (main === undefined) await newTab({ folder: dir })
    else activate(main)
    if (last?.float != null && tabs.has(last.float)) areas.float.active = last.float
    if (last?.floatOpen && areas.float.active !== null) {
      openFloat()
      if (!float.maximized && areas.main.active !== null) activate(areas.main.active)
    }
    return
  }
  const saved = await apiIn(dir).loadTabs()
  const ids: TabId[] = []
  for (const tab of saved.tabs) {
    // 그새 끝난 원격 터미널은 건너뛴다.
    const id = tab.kind === '텍스트' ? newText({ ...tab, folder: dir }) : tab.kind === WEB_KIND ? newWeb({ ...tab, folder: dir }) : await newTab({ ...tab, folder: dir }).catch((err) => { console.error(err); return null })
    if (id !== null) ids.push(id)
  }
  if (tabs.has(ids[saved.floatActive])) activate(ids[saved.floatActive])
  const main = ids.filter((id) => tabs.get(id)?.area === 'main')
  if (main.length) activate(main.includes(ids[saved.active]) ? ids[saved.active] : main[0])
  else await newTab({ folder: dir })
  if (saved.floatOpen && areas.float.active !== null) {
    openFloat()
    if (!float.maximized && areas.main.active !== null) activate(areas.main.active)
  }
  restoredFolders.add(dir)
  await refreshSessions()
}

function tabStates() {
  return Object.fromEntries([...restoredFolders].map((dir) => {
    const own = [...tabs].filter(([, t]) => t.folder === dir)
    return [dir, {
      active: own.findIndex(([id]) => id === activeOf(dir, 'main')),
      floatActive: own.findIndex(([id]) => id === activeOf(dir, 'float')),
      floatOpen: dir === currentFolder ? float.open : !!folderActive.get(dir)?.floatOpen,
      tabs: own.map(([id, t]) => {
        if (isWeb(t)) return { id, area: t.area, name: t.name, kind: t.kind, url: t.url, mobile: t.mobile }
        if (t.saved !== undefined) return { id, area: t.area, name: t.name, kind: t.kind, content: t.term.getText(), file: t.file, saved: t.saved, rich: t.term.isRich() }
        t.content ??= t.serialize.serialize({ scrollback: 1000, excludeAltBuffer: true, excludeModes: true })
        return { id, area: t.area, name: t.name, kind: t.kind, command: t.command, content: t.content, cols: t.term.cols }
      }),
    }]
  }))
}
// 정상 종료는 beforeunload에서, 강제 종료는 주기 저장으로 대비한다.
setInterval(() => { if (restoredFolders.size) api.saveTabs(tabStates()) }, 10000)
addEventListener('beforeunload', () => { if (restoredFolders.size) api.saveTabsSync(tabStates()) })

// 빼면 그 공간의 탭을 저장하고 닫는다. 다시 추가하면 그대로 되살아난다.
// 원격 공간은 연결한 컴퓨터가 공유를 끄거나 연결을 끊을 때 묻지 않고 뺀다(quiet).
export async function removeSpace(space: Folder, quiet = false) {
  const own = [...tabs].filter(([, t]) => t.folder === space.path)
  const detail = isRemote(space.path) ? '탭은 닫히지만 터미널은 그 컴퓨터에서 계속 돕니다.' : '이 작업 공간의 탭이 모두 닫힙니다. 다시 추가하면 되살아납니다.'
  if (!quiet && own.length && !await ask(`‘${space.name}’을 목록에서 뺄까요?`, detail, '목록에서 빼기')) return
  if (restoredFolders.has(space.path)) api.saveTabsSync(tabStates())
  // 다른 컴퓨터의 공간이면 터미널은 그 컴퓨터에서 계속 돌게 두고 보지만 않는다.
  for (const [id, t] of own) {
    if (t.saved === undefined && !isWeb(t)) {
      if (isRemote(space.path) && typeof id !== 'number') api.detachTerminal(id)
      else api.kill(id) // 복사본의 로컬 터미널도 이 컴퓨터의 것이라 끈다
    }
    removeTab(id)
  }
  if (isRemote(space.path)) api.disableMirror(space.path).catch(console.error) // 보이지 않는 공간을 계속 맞추지 않는다(받은 파일은 남긴다)
  restoredFolders.delete(space.path)
  folderActive.delete(space.path)
  const rest = spaces().filter((s) => s.path !== space.path)
  localStorage.setItem('spaces', JSON.stringify(rest))
  refreshSpaces()
  if (space.path !== currentFolder) return
  currentFolder = null
  setCurrentSpace(null)
  if (rest.length) return void openFolder(rest[0])
  document.title = 'Miller Code'
  changed()
}

onDropSpace((space) => removeSpace(space, true))

// 테스트가 화면 안의 값을 읽는다.
Object.assign(window, { restoredFolders })
Object.defineProperty(window, 'activeId', { get: () => active })
