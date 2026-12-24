// 탭 줄, 터미널 칸, 텍스트 도구 막대, 플로팅 창
import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  FLOAT_MIN, activate, areas, claimSize, confirmClose, fitTab, sizeDiffers, useWorkspace, focusTerminal, finishRename, float, floatBounds, floatEnabled, folder, isMarkdown, layoutFloat, maximizeFloat,
  minimizeFloat, newTab, openFloat, renameTab, renaming, setRich, tabTitle, tabs, textNotice, type Area, type TabId,
  goWeb, isWeb, setWebMobile, type Tab,
} from './workspace'
import { api } from './api'

let menuTab: TabId | null = null

export function TabBar({ area }: { area: Area }) {
  const current = folder()
  const own = [...tabs].filter(([, t]) => t.area === area && t.folder === current)
  return (
    <div id={area === 'main' ? 'tabs' : 'float-tabs'} className="tabs" role="tablist" aria-label={area === 'main' ? '메인 탭' : '플로팅 탭'}>
      {own.map(([id, t]) => {
        const selected = areas[area].active === id
        return (
          <div
            key={id}
            className={['tab', selected && 'active', t.dirty && 'dirty'].filter(Boolean).join(' ')}
            data-tab={id}
            onContextMenu={(e) => {
              e.preventDefault()
              if (t.file) return // 저장한 문서의 탭 이름은 파일 이름이다
              menuTab = id
              const menu = document.getElementById('tab-menu')!
              menu.style.left = `${Math.min(e.clientX, innerWidth - 150)}px`
              menu.style.top = `${e.clientY}px`
              menu.showPopover()
            }}
          >
            {renaming === id && <RenameInput id={id} value={tabTitle(t)} />}
            <button className="tab-select" role="tab" aria-selected={selected} title={t.file ?? tabTitle(t)} hidden={renaming === id} onClick={() => activate(id)}>{tabTitle(t)}</button>
            <button className="tab-close" aria-label="탭 닫기" title="닫기" onClick={() => confirmClose(id)}>×</button>
          </div>
        )
      })}
    </div>
  )
}

function RenameInput({ id, value }: { id: TabId; value: string }) {
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useLayoutEffect(() => { input.current!.select(); input.current!.focus() }, [])
  const finish = (save: boolean) => {
    if (done.current) return // input을 지울 때 blur가 한 번 더 온다
    done.current = true
    finishRename(id, save ? input.current!.value.trim() : null)
  }
  return (
    <input
      ref={input}
      className="tab-rename"
      defaultValue={value}
      maxLength={60}
      aria-label="탭 이름"
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || !['Enter', 'Escape'].includes(e.key)) return // 한글 조합 중의 Enter는 글자 확정용
        e.preventDefault() // 막지 않으면 포커스를 받은 터미널에 Enter가 입력된다
        finish(e.key === 'Enter')
        focusTerminal()
      }}
    />
  )
}

export function TabMenu() {
  return (
    <div id="tab-menu" className="menu" popover="auto">
      <button id="rename-tab" onClick={(e) => { (e.currentTarget.parentElement as HTMLElement).hidePopover(); renameTab(menuTab) }}>이름 변경</button>
    </div>
  )
}

// 터미널과 편집기는 workspace.ts가 칸(.pane)을 만들어 여기에 직접 붙인다.
// 창 크기나 사이드바 폭이 바뀌면 보이는 터미널을 다시 맞춘다.
export function Panes({ area, children }: { area: Area; children?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const id = areas[area].active
      if (id !== null) fitTab(id)
    })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [area])
  return <div id={area === 'main' ? 'terminals' : 'float-terminals'} className="terminals" ref={box}>{children}<SizeNotice area={area} /></div>
}

// 다른 기기가 마지막으로 입력해 터미널이 그 기기의 크기로 보이면, 내 화면 크기로 되돌릴지 묻는다.
function SizeNotice({ area }: { area: Area }) {
  useWorkspace()
  const id = areas[area].active
  const t = id === null ? undefined : tabs.get(id)
  if (!t?.pty || !sizeDiffers(t)) return null
  return (
    <div className="size-notice" role="status">
      <span>다른 기기의 화면 크기({t.pty.cols}×{t.pty.rows})로 보이는 중입니다</span>
      <button onClick={() => { claimSize(id!); t.term.focus() }}>내 화면 크기로 복원</button>
    </div>
  )
}

const TOOLS = [
  ['h1', 'H1', '제목 1'], ['h2', 'H2', '제목 2'], ['h3', 'H3', '제목 3'],
  ['bold', 'B', '굵게'], ['italic', 'I', '기울임'], ['strike', 'S', '취소선'], ['code', '<>', '코드'],
  ['bulletList', '•', '목록'], ['orderedList', '1.', '번호 목록'], ['taskList', '☑', '할 일 목록'],
  ['blockquote', '❝', '인용'], ['codeBlock', '{ }', '코드 블록'], ['table', '⊞', '표'],
] as const

// 텍스트 탭의 도구 막대. 칸 안의 .text-bar에 그린다.
export function TextBars() {
  return [...tabs].filter(([, t]) => t.saved !== undefined && t.term).map(([id, t]) => {
    const bar = t.pane.querySelector<HTMLElement>('.text-bar')!
    const rich: boolean = t.term.isRich()
    bar.hidden = !isMarkdown(t) && !rich // 마크다운이 아닌 파일은 소스로만 편집한다
    return createPortal(
      <>
        <div className="text-tools" hidden={!rich}>
          {TOOLS.map(([tool, label, title]) => (
            <button
              key={tool}
              className={`tool-${tool}`}
              data-tool={tool}
              title={title}
              aria-label={title}
              aria-pressed={rich && t.term.isActive(tool)}
              onMouseDown={(e) => e.preventDefault()} // 글의 선택 영역을 유지한다
              onClick={() => t.term.run(tool)}
            >{label}</button>
          ))}
        </div>
        <span className="text-notice" role="status">{textNotice.get(id) ?? ''}</span>
        <div className="text-modes">
          {([['source', '소스'], ['rich', '리치']] as const).map(([mode, label]) => (
            <button key={mode} data-mode={mode} aria-pressed={(mode === 'rich') === rich} onClick={() => { setRich(id, mode === 'rich'); t.term.focus() }}>{label}</button>
          ))}
        </div>
      </>,
      bar,
      String(id),
    )
  })
}

// 웹 탭의 주소창. 칸 안의 .web-bar에 그린다.
export function WebBars() {
  return [...tabs].filter(([, t]) => isWeb(t) && t.term).map(([id, t]) => createPortal(<WebBar id={id} t={t} />, t.pane.querySelector<HTMLElement>('.web-bar')!, String(id)))
}

function WebBar({ id, t }: { id: TabId; t: Tab }) {
  const view = t.term.view
  const input = useRef<HTMLInputElement>(null)
  // 고치는 중이 아니면 주소창을 지금 주소로 맞춘다.
  useEffect(() => { if (input.current && document.activeElement !== input.current) input.current.value = t.url ?? '' })
  const can = (method: string) => { try { return view[method]() } catch { return false } } // 처음 불러오기 전에는 부르면 오류가 난다
  return (
    <>
      <button className="icon" aria-label="뒤로" title="뒤로" disabled={!can('canGoBack')} onClick={() => view.goBack()}>←</button>
      <button className="icon" aria-label="앞으로" title="앞으로" disabled={!can('canGoForward')} onClick={() => view.goForward()}>→</button>
      <button className="icon" aria-label="새로고침" title="새로고침" onClick={() => view.reload()}>↻</button>
      <input
        ref={input}
        className="web-address"
        aria-label="주소"
        spellCheck={false}
        defaultValue={t.url}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { goWeb(id, e.currentTarget.value); e.currentTarget.blur() }
          if (e.key === 'Escape') { e.currentTarget.value = t.url ?? ''; e.currentTarget.blur() }
        }}
        onFocus={(e) => e.currentTarget.select()}
      />
      <button className="web-toggle" aria-pressed={!!t.mobile} title="휴대폰 크기와 터치로 보기" onClick={() => setWebMobile(id, !t.mobile)}>휴대폰</button>
      <button className="icon" aria-label="개발자 도구" title="개발자 도구" onClick={() => api.webDevTools(view.getWebContentsId()).catch(console.error)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m16 18 6-6-6-6M8 6l-6 6 6 6" /></svg>
      </button>
      {t.loadError && <p className="web-error" role="alert">{t.loadError}</p>}
    </>
  )
}

export function OpenFloat() {
  return (
    <button id="open-float" aria-label="플로팅 디스플레이 열기" title="플로팅 디스플레이 열기" hidden={!floatEnabled() || float.open} onClick={openFloat}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><path d="M6 12.5H3.5a1.5 1.5 0 0 1-1.5-1.5V4a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 14 4v2" /><rect x="7.5" y="8" width="8.5" height="7.5" rx="1.5" /></svg>
    </button>
  )
}

type Rect = ReturnType<typeof layoutFloat>
const EDGES = ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'] as const

// 끄는 동안 시작 위치에서 움직인 만큼을 change에 넘긴다.
function useDrag(change: (rect: Rect, dx: number, dy: number) => Rect) {
  const start = useRef<{ x: number; y: number; rect: Rect } | null>(null)
  return {
    onMouseDown: (e: React.MouseEvent) => { if (e.target === e.currentTarget) e.preventDefault() },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || e.target !== e.currentTarget || float.maximized) return
      start.current = { x: e.clientX, y: e.clientY, rect: layoutFloat() }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: React.PointerEvent) => {
      const from = start.current
      if (!from || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      float.rect = change(from.rect, e.clientX - from.x, e.clientY - from.y)
      float.rect = layoutFloat()
    },
    onLostPointerCapture: () => {
      start.current = null
      localStorage.setItem('floatRect', JSON.stringify(float.rect))
    },
  }
}

function Edge({ edge }: { edge: (typeof EDGES)[number] }) {
  const drag = useDrag((rect, dx, dy) => {
    const bounds = floatBounds()
    const right = rect.x + rect.width
    const bottom = rect.y + rect.height
    const next = { ...rect }
    // 끌지 않는 반대쪽 변은 제자리에 있어야 한다.
    if (edge.includes('e')) next.width = Math.min(rect.width + dx, bounds.width - rect.x)
    if (edge.includes('s')) next.height = Math.min(rect.height + dy, bounds.top + bounds.height - rect.y)
    if (edge.includes('w')) {
      next.x = Math.min(Math.max(rect.x + dx, 0), right - FLOAT_MIN.width)
      next.width = right - next.x
    }
    if (edge.includes('n')) {
      next.y = Math.min(Math.max(rect.y + dy, bounds.top), bottom - FLOAT_MIN.height)
      next.height = bottom - next.y
    }
    return next
  })
  return <div className="edge" data-edge={edge} {...drag} />
}

export function Float() {
  const move = useDrag((rect, dx, dy) => ({ ...rect, x: rect.x + dx, y: rect.y + dy }))
  const label = float.maximized ? '이전 크기로' : '최대화'
  useLayoutEffect(() => { layoutFloat() }, [])
  return (
    <section id="float" className={[!float.open && 'minimized', float.maximized && 'maximized'].filter(Boolean).join(' ')} aria-label="플로팅 디스플레이" inert={!float.open}>
      <header {...move} onDoubleClick={(e) => { if (e.target === e.currentTarget) maximizeFloat(!float.maximized) }}>
        <TabBar area="float" />
        <button id="float-new-tab" className="icon new-tab" aria-label="새 터미널" title="새 터미널" onClick={() => newTab({ area: 'float' })}>+</button>
        <div className="window-buttons">
          <button id="float-minimize" className="icon" aria-label="최소화" title="최소화" onClick={minimizeFloat}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><path d="M3 10.5h8" /></svg>
          </button>
          <button id="float-maximize" className="icon" aria-label={label} title={label} onClick={() => maximizeFloat(!float.maximized)}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><rect className="when-normal" x="2.5" y="2.5" width="9" height="9" rx="1" /><path className="when-maximized" d="M4.5 4.5v-2h7v7h-2M2.5 4.5h7v7h-7z" /></svg>
          </button>
        </div>
      </header>
      <Panes area="float" />
      {EDGES.map((edge) => <Edge key={edge} edge={edge} />)}
    </section>
  )
}
