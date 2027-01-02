// 세션 목록을 에픽별로 묶어 보여 준다. 검색, 필터, 에픽 추가·배정.
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { api, isRemote, type Epic, type Session } from '../api'
import { ask, openRunners } from '../dialogs'
import { activate, confirmClose, folder as currentFolder, newClaude, newText, retitle, tabs } from '../workspace'
import { Markdown, showBoard } from './Board'
import { Icon, showMenu } from './Sidebar'
import { refreshSessions, useStore } from './store'

const NO_EPIC = ''
const NO_EPIC_ITEM: Epic = { id: NO_EPIC, title: '에픽 없음' }
const savedSet = (key: string) => new Set<string>(JSON.parse(localStorage.getItem(key) ?? '[]'))
const saveSet = (key: string, set: Set<string>) => localStorage.setItem(key, JSON.stringify([...set]))
const sessionTabs = (id: string) => [...tabs].filter(([, t]) => t.session === id).map(([tabId]) => tabId)
const errorText = (err: Error) => err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

async function assignEpic(session: string, epic: string) {
  if (!session) return
  await api.epics('assign', session, epic || null)
  refreshSessions()
}

// 에픽 안내 문서는 휴대폰처럼 모달로 읽는다(원격 작업 공간이어도 그 컴퓨터에 읽어 달라고 한다).
// 고쳐 쓰려면 이 컴퓨터의 작업 공간에서 '탭에서 편집'으로 연다.
let showEpicDoc: (epic: Epic) => void = () => {}
function openEpicDoc(epic: Epic) { showEpicDoc(epic) }

function EpicDocDialog() {
  const [epic, setEpic] = useState<Epic | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    showEpicDoc = (next) => {
      setEpic(next)
      setText(null)
      setError('')
      api.epics('read', next.id).then((t: string | null) => setText(t ?? ''), (err: Error) => setError(errorText(err)))
      if (!dialog.current!.open) dialog.current!.showModal()
    }
  }, [])
  const remote = isRemote(currentFolder())
  return (
    <dialog id="epic-doc-view" aria-labelledby="epic-doc-title" ref={dialog} onClose={() => setEpic(null)} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
      <button className="icon epic-doc-close" aria-label="안내 문서 닫기" title="닫기" onClick={() => dialog.current!.close()}>×</button>
      {epic && (
        <article>
          <p className="epic-doc-kind">에픽 안내 문서</p>
          <h1 id="epic-doc-title">{epic.title}</h1>
          {error ? <p className="error">{error}</p>
            : text == null ? <p className="muted">불러오는 중…</p>
            : text.trim() ? <Markdown text={text} />
            : <p className="muted">아직 비어 있습니다. 이 에픽에서 일하는 Claude가 알게 된 목표, 구조, 함정을 여기에 채워 갑니다.</p>}
          {!remote && <div className="epic-doc-actions"><button type="button" onClick={() => { dialog.current!.close(); editEpicDoc(epic.id) }}>탭에서 편집</button></div>}
        </article>
      )}
    </dialog>
  )
}

async function editEpicDoc(id: string) {
  const file: string | null = await api.epics('doc', id)
  if (!file) return
  const open = [...tabs].find(([, t]) => t.file === file)
  if (open) return activate(open[0])
  const content = (await api.readDocument(file)) ?? ''
  newText({ name: file.slice(file.lastIndexOf('/') + 1), file, content, saved: content })
}

// 목록 안에서 이름을 받는다. submit이 실패하면 오류 문구를 보여 주고 그대로 둔다.
type Draft = { kind: 'new' } | { kind: 'epic'; epic: Epic } | { kind: 'session'; session: Session }
function NameDraft({ label, value = '', submit, done }: { label: string; value?: string; submit: (name: string) => Promise<unknown>; done: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const closed = useRef(false)
  useLayoutEffect(() => { input.current!.select(); input.current!.focus() }, [])
  const close = () => {
    if (closed.current) return
    closed.current = true
    done()
  }
  const finish = async (leaving: boolean) => {
    const name = input.current!.value.trim()
    if (busy.current || closed.current) return
    if (!name || name === value) return close()
    busy.current = true
    const message = await submit(name).then(() => '', errorText)
    busy.current = false
    if (message && !leaving) return setError(message)
    close()
  }
  return (
    <div className="epic-draft">
      <input
        ref={input}
        className="epic-name"
        defaultValue={value}
        maxLength={80}
        aria-label={label}
        onInput={() => setError('')}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return // 한글 조합 중의 Enter는 글자 확정용
          if (e.key === 'Enter') finish(false)
          else if (e.key === 'Escape') close()
        }}
      />
      <p role="alert">{error}</p>
    </div>
  )
}

function EpicPick({ dialog, session }: { dialog: React.RefObject<HTMLDialogElement | null>; session: Session | null }) {
  const { epics } = useStore()
  const [query, setQuery] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const current = session?.epic ?? NO_EPIC
  // 닫힌 에픽에는 새로 넣지 않는다. 지금 들어 있는 에픽이면 표시만 한다.
  const shown = [...epics, NO_EPIC_ITEM].filter((epic) => (!epic.closed || epic.id === current) && epic.title.toLowerCase().includes(query.trim().toLowerCase()))
  const pick = (epic: Epic) => { dialog.current!.close(); if (session) assignEpic(session.id, epic.id) }
  return (
    <dialog id="epic-pick" aria-label="에픽 변경" ref={dialog} onClose={() => setQuery('')} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
      <input
        id="epic-pick-search"
        type="search"
        placeholder="에픽 검색"
        aria-label="에픽 검색"
        spellCheck={false}
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') { e.preventDefault(); if (shown[0]) pick(shown[0]) }
          if (e.key === 'ArrowDown') { e.preventDefault(); list.current!.querySelector('button')?.focus() }
        }}
      />
      <ul
        id="epic-pick-list"
        role="listbox"
        aria-label="에픽"
        ref={list}
        onKeyDown={(e) => {
          const step = ({ ArrowDown: 'nextElementSibling', ArrowUp: 'previousElementSibling' } as const)[e.key as 'ArrowDown' | 'ArrowUp']
          if (!step) return
          e.preventDefault()
          const item = (e.target as HTMLElement).parentElement![step]
          ;((item?.querySelector('button') as HTMLElement | null) ?? (e.key === 'ArrowUp' ? document.getElementById('epic-pick-search') : null))?.focus()
        }}
      >
        {shown.map((epic) => (
          <li key={epic.id}><button role="option" aria-selected={epic.id === current} onClick={() => pick(epic)}>{epic.title}</button></li>
        ))}
      </ul>
    </dialog>
  )
}

function SessionItem({ session, draft, menu }: { session: Session; draft: React.ReactNode; menu: (x: number, y: number) => void }) {
  return (
    <>
      <li hidden={!!draft}>
        <button
          className={['session', session.decisions > 0 && 'decision', session.unread > 0 && 'done'].filter(Boolean).join(' ')}
          data-session={session.id}
          draggable
          onClick={() => showBoard(session)}
          onContextMenu={(e) => { e.preventDefault(); menu(e.clientX, e.clientY) }}
          onDragStart={(e) => e.dataTransfer.setData('miller/session', session.id)}
        >
          <span className="session-title">{session.title}</span>
          <span className="session-info">
            {!!session.working && <span className="session-working"><span className="spinner" aria-hidden="true" />작업 중 {session.working}</span>}
            {!!session.decisions && <span className="dot decision">결정 {session.decisions}</span>}
            {!!session.unread && <span className="dot done">완료 {session.unread}</span>}
          </span>
        </button>
        <Icon label="세션 메뉴" className="session-more" onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          menu(box.left, box.bottom + 4)
        }}><path d="M3 4.5h10M3 8h10M3 11.5h10" /></Icon>
      </li>
      {draft}
    </>
  )
}

export function Sessions({ hidden }: { hidden: boolean }) {
  const { sessions, epics, message } = useStore()
  const folder = currentFolder()
  const [query, setQuery] = useState('')
  const [, setSaved] = useState(0) // 에픽 필터와 접힘은 폴더마다 localStorage에 둔다
  const [draft, setDraft] = useState<Draft | null>(null)
  const [menuSession, setMenuSession] = useState<Session | null>(null)
  const [menuEpic, setMenuEpic] = useState<Epic | null>(null)
  const sessionMenu = useRef<HTMLDivElement>(null)
  const epicMenu = useRef<HTMLDivElement>(null)
  const pickDialog = useRef<HTMLDialogElement>(null)
  const [drop, setDrop] = useState<string | null>(null)

  const filtered = savedSet(`hiddenEpics:${folder}`) // 필터에서 끈 에픽
  const closed = savedSet(`closedEpics:${folder}`) // 접은 에픽
  const showDone = localStorage.getItem(`showClosedEpics:${folder}`) === '1' // 닫힌 에픽도 보기
  const toggleIn = (key: string, id: string, on: boolean) => {
    const set = savedSet(key)
    if (on) set.add(id)
    else set.delete(id)
    saveSet(key, set)
    setSaved((n) => n + 1)
  }

  const q = query.trim().toLowerCase()
  const matches = (text: string) => !q || text.toLowerCase().includes(q)
  const known = new Set(epics.map((e) => e.id))
  // 열린 에픽 → 닫힌 에픽(보기를 켰을 때) → 에픽 없음
  const ordered = [...epics.filter((e) => !e.closed), ...(showDone ? epics.filter((e) => e.closed) : []), NO_EPIC_ITEM]
  const groups = ordered.filter((e) => !filtered.has(e.id)).flatMap((epic) => {
    const own = sessions.filter((s) => (known.has(s.epic ?? '') ? s.epic : NO_EPIC) === epic.id)
    const shown = matches(epic.title) && epic.id !== NO_EPIC ? own : own.filter((s) => matches(s.title))
    if (q && !shown.length && (epic.id === NO_EPIC || !matches(epic.title))) return []
    return [{ epic, shown, folded: closed.has(epic.id) && !q }]
  })

  const doneDraft = () => { setDraft(null); refreshSessions() }
  const nameDraft = (d: Draft) => {
    if (d.kind === 'new') return <NameDraft label="새 에픽 이름" submit={(name) => api.epics('add', name)} done={doneDraft} />
    if (d.kind === 'session') return <NameDraft label="세션 이름" value={d.session.title} submit={(name) => api.renameSessionById(d.session.id, name)} done={doneDraft} />
    const epic = d.epic
    return <NameDraft label="에픽 이름" value={epic.title} done={doneDraft} submit={async (name) => {
      const file = await api.epics('doc', epic.id)
      await api.epics('rename', epic.id, name)
      // 열려 있는 안내 문서 탭도 새 파일을 가리키게 한다.
      const open = [...tabs.values()].find((t) => t.file === file)
      if (open) {
        open.file = await api.epics('doc', epic.id)
        open.name = open.file!.slice(open.file!.lastIndexOf('/') + 1)
        retitle(open)
      }
    }} />
  }
  const startDraft = (d: Draft) => { if (!draft) setDraft(d) }
  const openSessionMenu = (session: Session) => (x: number, y: number) => {
    flushSync(() => setMenuSession(session))
    showMenu(sessionMenu.current, x, y)
  }
  const hideMenus = () => { sessionMenu.current!.hidePopover(); epicMenu.current!.hidePopover() }

  return (
    <section id="session-view" hidden={hidden}>
      <div className="epic-bar">
        <input id="epic-search" type="search" placeholder="검색" aria-label="에픽·세션 검색" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
        <button id="epic-filter" className={filtered.size ? 'icon active' : 'icon'} popoverTarget="epic-filter-menu" aria-label="에픽 필터" title="에픽 필터">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><path d="M2 3h12l-4.5 5.5V13l-3 1.5v-6z" /></svg>
        </button>
        <button id="add-epic" className="icon" aria-label="에픽 추가" title="에픽 추가" onClick={() => startDraft({ kind: 'new' })}>+</button>
        {/* 실행 위치: 서버의 작업 공간 세션을 다른 컴퓨터에서 돌린다 */}
        {folder && isRemote(folder) && (
          <button id="runners-open" className="icon" aria-label="실행 위치" title="실행 위치 (세션을 돌릴 다른 컴퓨터)" onClick={() => openRunners(folder)}>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="8.5" rx="1.2" /><path d="M5.5 14h5M8 11v3" /></svg>
          </button>
        )}
      </div>
      <div id="epic-filter-menu" className="menu" popover="auto">
        {[...epics, NO_EPIC_ITEM].map((epic) => (
          <label key={epic.id} className={epic.closed ? 'done' : undefined}>
            <input type="checkbox" checked={!filtered.has(epic.id)} onChange={(e) => toggleIn(`hiddenEpics:${folder}`, epic.id, !e.target.checked)} />
            <span>{epic.title}</span>
          </label>
        ))}
        <hr />
        <label>
          <input type="checkbox" checked={showDone} onChange={(e) => {
            localStorage.setItem(`showClosedEpics:${folder}`, e.target.checked ? '1' : '0')
            setSaved((n) => n + 1)
          }} />
          <span>닫힌 에픽 보기</span>
        </label>
      </div>
      <p id="session-message" hidden={!message}>{message}</p>
      <ul id="sessions">
        {draft?.kind === 'new' && nameDraft(draft)}
        {groups.map(({ epic, shown, folded }) => {
          const renaming = draft?.kind === 'epic' && draft.epic.id === epic.id
          return (
            <li key={epic.id} className={epic.closed ? 'epic done' : 'epic'}>
              <div
                className={drop === epic.id ? 'epic-head drop' : 'epic-head'}
                hidden={renaming}
                // 세션을 끌어다 놓으면 이 에픽에 넣는다.
                onDragOver={(e) => { if (e.dataTransfer.types.includes('miller/session')) { e.preventDefault(); setDrop(epic.id) } }}
                onDragLeave={() => setDrop(null)}
                onDrop={(e) => { setDrop(null); assignEpic(e.dataTransfer.getData('miller/session'), epic.id) }}
              >
                {/* 접기·펼치기는 화살표로, 에픽 이름을 누르면 안내 문서를 띄운다(휴대폰과 같다). '에픽 없음'은 문서가 없어 이름도 접기·펼치기다. */}
                <button
                  className="epic-fold"
                  aria-expanded={!folded}
                  aria-label={`${epic.title} ${folded ? '펼치기' : '접기'}`}
                  onClick={() => toggleIn(`closedEpics:${folder}`, epic.id, !closed.has(epic.id))}
                />
                <button
                  className="epic-toggle"
                  data-epic={epic.id}
                  title={epic.id !== NO_EPIC ? `${epic.title}\n누르면 안내 문서를 봅니다` : undefined}
                  onClick={epic.id === NO_EPIC ? () => toggleIn(`closedEpics:${folder}`, epic.id, !closed.has(epic.id)) : () => openEpicDoc(epic)}
                  onContextMenu={epic.id === NO_EPIC ? undefined : (e) => {
                    e.preventDefault()
                    flushSync(() => setMenuEpic(epic))
                    showMenu(epicMenu.current, e.clientX, e.clientY)
                  }}
                >
                  <span className="epic-title">{epic.title}</span>
                  <span className="epic-count">{shown.length}</span>
                  {epic.closed && <span className="epic-state">닫힘</span>}
                </button>
                {/* 이 에픽에 배정된 새 Claude 세션을 연다. '에픽 없음'에서는 배정 없이 연다. */}
                {!epic.closed && (
                  <Icon label={epic.id === NO_EPIC ? '새 Claude 세션' : '이 에픽에서 새 Claude 세션'} className="epic-add" onClick={() => newClaude(epic.id || undefined)}><path d="M8 3v10M3 8h10" /></Icon>
                )}
              </div>
              {renaming && nameDraft(draft)}
              <ul hidden={folded}>
                {shown.map((session) => (
                  <SessionItem
                    key={session.id}
                    session={session}
                    draft={draft?.kind === 'session' && draft.session.id === session.id ? nameDraft(draft) : null}
                    menu={openSessionMenu(session)}
                  />
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
      {createPortal(
        <>
          <EpicDocDialog />
          <div id="session-menu" className="menu" popover="auto" ref={sessionMenu}>
            <button id="session-rename" onClick={() => { hideMenus(); if (menuSession) startDraft({ kind: 'session', session: menuSession }) }}>이름 변경</button>
            {/* 탭에 열려 있을 때만 닫을 수 있다 */}
            <button id="session-close" disabled={!menuSession || !sessionTabs(menuSession.id).length} onClick={async () => {
              hideMenus()
              for (const id of sessionTabs(menuSession!.id)) await confirmClose(id)
            }}>닫기</button>
            <button id="session-epic" onClick={() => { hideMenus(); pickDialog.current!.showModal() }}>에픽 변경</button>
          </div>
          <div id="epic-menu" className="menu" popover="auto" ref={epicMenu}>
            <button id="epic-doc" onClick={() => { hideMenus(); openEpicDoc(menuEpic!) }}>안내 문서 열기</button>
            <button id="epic-new-session" hidden={!!menuEpic?.closed} onClick={() => { hideMenus(); newClaude(menuEpic!.id) }}>새 Claude 세션</button>
            <hr />
            <button id="epic-rename" onClick={() => { hideMenus(); if (menuEpic) startDraft({ kind: 'epic', epic: menuEpic }) }}>이름 변경</button>
            <button id="epic-state" onClick={async () => {
              hideMenus()
              await api.epics('close', menuEpic!.id, !menuEpic!.closed)
              refreshSessions()
            }}>{menuEpic?.closed ? '다시 열기' : '에픽 닫기'}</button>
            <button id="epic-remove" onClick={async () => {
              hideMenus()
              const epic = menuEpic!
              if (!await ask(`‘${epic.title}’ 에픽을 삭제할까요?`, '안내 문서도 삭제됩니다. 세션은 에픽 없음으로 옮겨집니다.', '삭제')) return
              await api.epics('remove', epic.id)
              refreshSessions()
            }}>삭제</button>
          </div>
          <EpicPick dialog={pickDialog} session={menuSession} />
        </>,
        document.body,
      )}
    </section>
  )
}
