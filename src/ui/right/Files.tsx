// 오른쪽 사이드바의 파일 탭
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { type Entry, api, isRemote } from '../api'
import { ask } from '../dialogs'
import { activate, folder as currentFolder, newText, retitle, tabs } from '../workspace'
import { useRefresh } from '../refresh'

const INDENT = 14
const joinFile = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
const parentOf = (file: string) => file.slice(0, Math.max(0, file.lastIndexOf('/')))

// 트리 안에서 이름을 입력받는 줄. after 뒤에 놓고(없으면 맨 위), 이름을 바꾸는 중이면 hide 줄을 숨긴다.
type Draft = {
  dir: string
  label: string
  value: string
  isDir: boolean
  after: string | null
  hide?: string
  submit: (name: string) => Promise<{ error?: string }>
  done?: (file: string) => void
}

// 텍스트 탭으로 연다. 이미 열려 있으면 그 탭으로 간다.
export async function openFile(name: string, setError: (message: string) => void) {
  const { value, file, error } = await api.readFile(name)
  setError(error ?? '')
  if (error) return
  const open = [...tabs].find(([, t]) => t.file === file)
  if (open) activate(open[0])
  else newText({ name: name.slice(name.lastIndexOf('/') + 1), file, content: value, saved: value })
}

export function Files({ active, shown }: { active: boolean; shown: boolean }) {
  const [dirs, setDirs] = useState<Record<string, Entry[]>>({})
  const [openDirs, setOpenDirs] = useState(new Set<string>())
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [menu, setMenu] = useState({ dir: '', file: '' })
  const tree = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const focusNext = useRef<string | null>(null)
  const state = useRef({ folder: null as string | null, request: 0, dirs, openDirs, draft, active })
  Object.assign(state.current, { dirs, openDirs, draft, active })

  const load = useCallback(async (opened = state.current.openDirs) => {
    const s = state.current
    if (!s.active || !currentFolder()) return
    if (s.folder !== currentFolder()) {
      s.folder = currentFolder()
      setDraft(null)
      opened = new Set()
      setOpenDirs(opened)
      setDirs({})
    } else if (s.draft) return // 이름을 입력하는 동안은 다시 그리지 않는다
    const current = ++s.request
    const loaded = await api.listFiles(['', ...opened])
    if (current !== s.request || state.current.draft) return
    setDirs((old) => (JSON.stringify(old) === JSON.stringify(loaded) ? old : loaded))
  }, [])
  useRefresh('files', () => load())
  useEffect(() => { if (active) load() }, [active, load])

  // 다시 그린 뒤 고른 줄로 초점을 옮긴다.
  useLayoutEffect(() => {
    if (!focusNext.current) return
    const row = tree.current?.querySelector<HTMLElement>(`[data-file="${CSS.escape(focusNext.current)}"]`)
    if (row) { row.focus(); focusNext.current = null }
  })

  const changeDirs = (change: (set: Set<string>) => void) => {
    const next = new Set(state.current.openDirs)
    change(next)
    state.current.openDirs = next
    setOpenDirs(next)
    return load(next)
  }
  const toggleDir = (dir: string) => changeDirs((set) => {
    if (!set.delete(dir)) return void set.add(dir)
    for (const child of set) if (child.startsWith(`${dir}/`)) set.delete(child)
  })

  const rows: React.ReactNode[] = []
  const draftRow = draft && <DraftRow key="draft" draft={draft} close={(focus) => { state.current.draft = null; setDraft(null); focusNext.current = focus; load() }} />
  if (draft?.after === null) rows.push(draftRow)
  const isDir = new Map<string, boolean>()
  const add = (dir: string, depth: number) => {
    for (const entry of dirs[dir] ?? []) {
      const file = joinFile(dir, entry.name)
      isDir.set(file, entry.dir)
      const expanded = openDirs.has(file)
      rows.push(
        <button
          key={file} className={entry.dir ? 'file dir' : 'file'} data-file={file} title={file} hidden={draft?.hide === file}
          style={{ paddingLeft: `${8 + depth * INDENT + (entry.dir ? 0 : 16)}px` }}
          role="treeitem" aria-level={depth + 1} aria-expanded={entry.dir ? expanded : undefined}
          onClick={() => (entry.dir ? toggleDir(file) : openFile(file, setError))}
        >
          <svg aria-hidden="true"><use href={`#icon-${!entry.dir ? 'file' : expanded ? 'folder-open' : 'folder'}`} /></svg>
          {entry.name}
        </button>,
      )
      if (draft?.after === file) rows.push(draftRow)
      if (entry.dir && expanded) add(file, depth + 1)
    }
  }
  add('', 0)

  const startDraft = (next: Draft) => {
    if (state.current.draft) return
    state.current.draft = next
    flushSync(() => setDraft(next)) // 바로 입력칸에 초점을 줘야 곧장 친 글자를 잃지 않는다
  }
  const createIn = async (dir: string, folder: boolean) => {
    menuRef.current?.hidePopover()
    if (dir && !state.current.openDirs.has(dir)) await changeDirs((set) => void set.add(dir))
    startDraft({
      dir, label: folder ? '새 폴더 이름' : '새 파일 이름', value: '', isDir: folder, after: dir || null,
      submit: (name) => api.createFile(dir, name, folder),
      done: folder ? undefined : (file) => openFile(file, setError),
    })
  }
  const renameFile = (file: string) => {
    menuRef.current?.hidePopover()
    const dir = parentOf(file)
    startDraft({
      dir, label: '새 이름', value: file.slice(file.lastIndexOf('/') + 1), isDir: !!isDir.get(file), after: file, hide: file,
      submit: async (name) => {
        const result = await api.renameFile(file, name)
        if (!result.error) followRename(file, joinFile(dir, result.name), result)
        return result
      },
    })
  }
  // 펼쳐 둔 폴더와 열어 둔 문서가 새 경로를 따라가게 한다.
  const followRename = (file: string, renamed: string, { from, to }: { from: string; to: string }) => {
    const next = new Set([...state.current.openDirs].map((open) => (open === file || open.startsWith(`${file}/`) ? renamed + open.slice(file.length) : open)))
    state.current.openDirs = next
    setOpenDirs(next)
    for (const t of tabs.values()) {
      if (t.file !== from && !t.file?.startsWith(`${from}/`)) continue
      t.file = to + t.file!.slice(from.length)
      t.name = t.file.slice(t.file.lastIndexOf('/') + 1)
      retitle(t)
    }
  }
  const duplicateFile = async (file: string) => {
    const { name, error } = await api.duplicateFile(file)
    setError(error ?? '')
    if (error) return
    focusNext.current = joinFile(parentOf(file), name)
    load()
  }
  const trashFile = async (file: string) => {
    if (!await ask(`‘${file.slice(file.lastIndexOf('/') + 1)}’ 항목을 삭제할까요?`, '휴지통으로 옮깁니다.', '삭제')) return
    const { target, error } = await api.trashFile(file)
    setError(error ?? '')
    if (error) return
    await changeDirs((set) => { for (const open of [...set]) if (open === file || open.startsWith(`${file}/`)) set.delete(open) })
    // 열어 둔 문서는 글을 잃지 않게 저장하지 않은 문서로 남긴다.
    for (const t of tabs.values()) {
      if (t.file !== target && !t.file?.startsWith(`${target}/`)) continue
      Object.assign(t, { file: null, saved: '' })
      retitle(t)
    }
  }
  const onMenu = (action: (file: string) => unknown) => () => { menuRef.current?.hidePopover(); action(menu.file) }

  return (
    <div
      id="files" role="tabpanel" aria-labelledby="files-tab" hidden={!shown}
      // 폴더에서 열면 그 폴더 안에, 파일에서 열면 같은 폴더에, 빈 곳에서 열면 작업 폴더에 만든다.
      onContextMenu={(e) => {
        const target = e.target as HTMLElement
        if (target.closest('.draft')) return
        e.preventDefault()
        const row = target.closest<HTMLElement>('.file')
        const file = row?.dataset.file ?? ''
        setMenu({ file, dir: row?.classList.contains('dir') ? file : parentOf(file) })
        setError('')
        const popup = menuRef.current!
        popup.style.left = `${Math.min(e.clientX, innerWidth - 170)}px`
        popup.showPopover()
        popup.style.top = `${Math.min(e.clientY, innerHeight - popup.offsetHeight - 8)}px`
      }}
    >
      <p id="file-error" role="alert">{error}</p>
      <div
        id="file-tree" role="tree" aria-label="파일" ref={tree}
        onKeyDown={(e) => {
          const row = (e.target as HTMLElement).closest<HTMLElement>('.file')
          if (!row) return
          const expanded = row.getAttribute('aria-expanded')
          if (e.key === 'ArrowDown') (row.nextElementSibling as HTMLElement | null)?.focus()
          else if (e.key === 'ArrowUp') (row.previousElementSibling as HTMLElement | null)?.focus()
          else if (e.key === 'ArrowRight' && expanded === 'false') toggleDir(row.dataset.file!)
          else if (e.key === 'ArrowLeft' && expanded === 'true') toggleDir(row.dataset.file!)
          else return
          e.preventDefault()
        }}
      >{rows}</div>
      <div id="file-menu" className="menu" popover="auto" ref={menuRef}>
        <button id="new-file" onClick={() => createIn(menu.dir, false)}>새 파일</button>
        <button id="new-folder" onClick={() => createIn(menu.dir, true)}>새 폴더</button>
        <div id="file-actions" hidden={!menu.file}>
          <hr />
          <button id="duplicate-file" onClick={onMenu(duplicateFile)}>복제</button>
          <button id="copy-path" onClick={onMenu(api.copyFilePath)}>경로 복사</button>
          {!isRemote(currentFolder()) && <button id="reveal-file" onClick={onMenu(api.revealFile)}>{navigator.platform.startsWith('Mac') ? 'Finder에서 보기' : '파일 관리자에서 보기'}</button>}
          <hr />
          <button id="rename-file" onClick={() => renameFile(menu.file)}>이름 변경</button>
          <button id="trash-file" onClick={onMenu(trashFile)}>삭제</button>
        </div>
      </div>
    </div>
  )
}

// submit이 오류를 돌려주면 입력칸 아래에 보여 준다. 끝나면 close(초점 줄)를 부른다.
function DraftRow({ draft, close }: { draft: Draft; close: (focus: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const closed = useRef(false)
  useEffect(() => {
    const field = input.current!
    field.focus()
    const dot = draft.value.lastIndexOf('.')
    field.setSelectionRange(0, draft.isDir || dot < 1 ? draft.value.length : dot) // 확장자는 남기고 고르게 한다
  }, [draft])
  const end = (focus: string | null) => {
    if (closed.current) return
    closed.current = true
    close(focus)
  }
  const finish = async (leaving: boolean) => {
    if (busy.current || closed.current) return
    const name = input.current!.value.trim()
    if (!name || name === draft.value) return end(null)
    busy.current = true
    const result = await draft.submit(name)
    busy.current = false
    if (closed.current) return
    if (result.error) {
      if (leaving) return end(null)
      return setError(result.error)
    }
    const file = joinFile(draft.dir, name)
    if (leaving) return end(null)
    if (draft.done) { end(null); draft.done(file) } else end(file)
  }
  return (
    <div className="draft" style={{ paddingLeft: `${draft.dir ? 8 + draft.dir.split('/').length * INDENT : 8}px` }}>
      <input
        ref={input} aria-label={draft.label} defaultValue={draft.value} spellCheck={false}
        onInput={() => setError('')}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return // 한글 조합 중의 Enter는 글자 확정용
          if (e.key === 'Enter') finish(false)
          else if (e.key === 'Escape') end(joinFile(draft.dir, draft.value))
        }}
      />
      <p role="alert">{error}</p>
    </div>
  )
}
