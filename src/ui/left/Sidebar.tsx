// 왼쪽 사이드바: 작업 공간 목록, 세션 목록 또는 칸반보드
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api, hostOf, isRemote, type MirrorStatus, type Space } from '../api'
import { openRemoteSpace } from '../dialogs'
import { folder as currentFolder, openFolder, openMirrorTerminal, removeSpace } from '../workspace'
import { makeResizable } from '../resizable'
import { Board } from './Board'
import { Sessions } from './Sessions'
import { toggleShare, useStore } from './store'

export const Icon = ({ label, children, className, ...props }: { label: string; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button className={className ? `icon ${className}` : 'icon'} title={label} aria-label={label} {...props}>
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">{children}</svg>
  </button>
)

// 우클릭이나 버튼 아래에 메뉴를 띄운다.
export function showMenu(menu: HTMLElement | null, x: number, y: number) {
  if (!menu) return
  menu.style.left = `${Math.min(x, innerWidth - 180)}px`
  menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight - 8)}px`
  menu.showPopover()
}

// 복사본 상태 설명: 어디에 받아 두었고 지금 맞는지
function mirrorTitle(m: MirrorStatus) {
  const state = { syncing: '맞추는 중', synced: `맞음 (파일 ${m.files ?? 0}개)`, offline: '호스트와 끊김', error: '오류' }[m.state]
  return `이 컴퓨터의 복사본: ${m.dir}\n${state}${m.error ? `\n${m.error}` : ''}`
}

function Spaces() {
  const { spaces, counts, shared, hosts, mirrors } = useStore()
  const addMenu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(localStorage.getItem('spacesOpen') !== '0')
  const [missing, setMissing] = useState(new Set<string>())
  const [target, setTarget] = useState<Space | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const current = currentFolder()
  const name = spaces.find((s) => s.path === current)?.name

  const choose = async (space: Space) => {
    if (space.path === current) return
    if (!await openFolder(space)) setMissing(new Set(missing).add(space.path))
  }
  return (
    <details id="spaces" open={open} onToggle={(e) => {
      setOpen(e.currentTarget.open)
      localStorage.setItem('spacesOpen', e.currentTarget.open ? '1' : '0')
    }}>
      {/* summary 안의 버튼이라 목록이 접히지 않게 막는다 */}
      <summary><span className="spaces-title">작업 공간{name && ` (${name})`}</span><button id="add-space" className="icon" aria-label="작업 공간 추가" title="작업 공간 추가" onClick={(e) => {
        e.preventDefault()
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
        showMenu(addMenu.current, box.left, box.bottom + 4)
      }}>+</button></summary>
      <ul id="space-list">
        {spaces.map((space) => {
          const host = isRemote(space.path) ? hosts[hostOf(space.path)] : undefined
          const offline = isRemote(space.path) && host?.status !== 'connected'
          return (
          <li key={space.path}>
            <button
              className={[space.path === current && 'active', (missing.has(space.path) || offline) && 'missing'].filter(Boolean).join(' ')}
              data-path={space.path}
              title={isRemote(space.path) ? `${space.host ?? hostOf(space.path)}: ${space.path.slice(space.path.indexOf('/', 9))}${offline && host?.error ? `\n${host.error}` : ''}` : space.path}
              onClick={() => choose(space)}
              onContextMenu={(e) => {
                e.preventDefault()
                setTarget(space)
                const box = menu.current!
                box.style.left = `${Math.min(e.clientX, innerWidth - 150)}px`
                box.style.top = `${e.clientY}px`
                box.showPopover()
              }}
            >
              <span className="space-name">{space.name}</span>
              {isRemote(space.path) && <span className="space-host" title={host?.via === 'relay' ? '다른 컴퓨터의 작업 공간 (릴레이로 연결, 종단 간 암호화)' : host?.via === 'direct' ? '다른 컴퓨터의 작업 공간 (Tailscale로 연결)' : '다른 컴퓨터의 작업 공간'}>@{space.host ?? hostOf(space.path).split('.')[0]}</span>}
              {mirrors[space.path] && <span className={`space-mirror ${mirrors[space.path].state}`} title={mirrorTitle(mirrors[space.path])} aria-label={mirrorTitle(mirrors[space.path])}>⇣</span>}
              {shared.includes(space.path) && <span className="space-shared" title="원격에 공유 중" aria-label="원격에 공유 중">⇅</span>}
              {!!counts[space.path]?.decisions && <span className="dot decision" title="결정 필요">{counts[space.path].decisions}</span>}
              {!!counts[space.path]?.unread && <span className="dot done" title="안 읽은 완료">{counts[space.path].unread}</span>}
            </button>
          </li>
          )
        })}
      </ul>
      {createPortal(
        <div id="space-menu" className="menu" popover="auto" ref={menu}>
          {target && !isRemote(target.path) && <button id="space-share" onClick={() => { menu.current!.hidePopover(); toggleShare(target) }}>{shared.includes(target.path) ? '원격 공유 끄기' : '원격 공유'}</button>}
          {target && isRemote(target.path) && (mirrors[target.path] ? <>
            <button id="mirror-terminal" onClick={async () => {
              menu.current!.hidePopover()
              if (target.path === current || await openFolder(target)) openMirrorTerminal(target.path).catch(console.error)
            }}>복사본에서 터미널 열기</button>
            <button id="mirror-reveal" onClick={() => { menu.current!.hidePopover(); api.revealMirror(target.path) }}>{navigator.platform.startsWith('Mac') ? '복사본을 Finder에서 보기' : '복사본 폴더 열기'}</button>
            <button id="mirror-sync" onClick={() => { menu.current!.hidePopover(); api.syncMirror(target.path) }}>지금 다시 맞추기</button>
            <button id="mirror-off" onClick={() => { menu.current!.hidePopover(); api.disableMirror(target.path) }}>복사본 그만 맞추기</button>
          </> : <button id="mirror-on" title="이 컴퓨터의 ~/Miller 아래에 파일을 받아 두고 호스트에서 바뀔 때마다 맞춥니다. 작업은 그대로 그 컴퓨터에서 합니다." onClick={() => {
            menu.current!.hidePopover()
            api.enableMirror(target.path, target.host ?? hosts[hostOf(target.path)]?.name).catch(console.error)
          }}>이 컴퓨터에 복사본 두기</button>)}
          <button id="space-remove" onClick={() => { menu.current!.hidePopover(); if (target) removeSpace(target) }}>목록에서 빼기</button>
        </div>,
        document.body,
      )}
      {createPortal(
        <div id="add-space-menu" className="menu" popover="auto" ref={addMenu}>
          <button id="add-local-space" onClick={() => { addMenu.current!.hidePopover(); openFolder() }}>이 컴퓨터의 폴더…</button>
          <button id="add-remote-space" onClick={() => { addMenu.current!.hidePopover(); openRemoteSpace() }}>다른 컴퓨터의 작업 공간…</button>
        </div>,
        document.body,
      )}
    </details>
  )
}

export function Sidebar() {
  const { board } = useStore()
  const aside = useRef<HTMLElement>(null)
  const resizer = useRef<HTMLDivElement>(null)
  useEffect(() => { makeResizable(resizer.current!, aside.current!, 'sidebarWidth', (x) => x) }, [])
  return (
    <aside id="sidebar" ref={aside}>
      <Spaces />
      <Sessions hidden={!!board || !currentFolder()} />
      {board && <Board key={board.id} board={board} />}
      <div id="resizer" ref={resizer} className="resizer" role="separator" aria-orientation="vertical" aria-label="사이드바 너비 조절" tabIndex={0} />
    </aside>
  )
}
