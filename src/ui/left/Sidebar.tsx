// 왼쪽 사이드바: 작업 공간 목록, 세션 목록 또는 칸반보드
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api, hostOf, isRemote, type MirrorStatus, type Space } from '../api'
import { ask, openRemoteSpace } from '../dialogs'
import { folder as currentFolder, openFolder, openMirrorTerminal, removeSpace } from '../workspace'
import { makeResizable } from '../resizable'
import { Board } from './Board'
import { Sessions } from './Sessions'
import { connectedHosts, forgetHost, toggleShare, useStore } from './store'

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
// 받을 파일 크기 기준의 진행률(0~100). 크기가 다 0이면 파일 수로 센다.
export function mirrorPercent(m?: MirrorStatus) {
  const p = m?.state === 'syncing' ? m.progress : undefined
  if (!p?.totalFiles) return null
  return Math.floor(100 * (p.totalBytes ? p.bytes / p.totalBytes : p.files / p.totalFiles))
}
const megabytes = (bytes: number) => (bytes / 1024 ** 2).toFixed(1)

function mirrorTitle(m: MirrorStatus) {
  const p = m.progress
  const percent = mirrorPercent(m)
  const step = !p ? '' : p.phase === 'list' ? ' · 호스트에서 파일 목록 받는 중'
    : p.phase === 'check' ? ` · 바뀐 파일 찾는 중 ${percent}% (${p.files} / ${p.totalFiles}개)`
    : ` · 받는 중 ${percent}% (파일 ${p.files} / ${p.totalFiles}개, ${megabytes(p.bytes)} / ${megabytes(p.totalBytes)} MB)`
  const state = { syncing: `맞추는 중${step}`, synced: `맞음 (파일 ${m.files ?? 0}개)`, offline: '호스트와 끊김', error: '오류' }[m.state]
  return `이 컴퓨터의 미러: ${m.dir}\n${state}${m.error ? `\n${m.error}` : ''}`
}

// 미러가 켜진 원격 공간에만 붙는 상태 표시(누를 수 없다). 켜고 끄기는 줄 끝 ⋯ 메뉴(오른쪽 클릭 메뉴와 같음)에서 한다.
// 작업 공간 버튼 안에 스위치를 두면 컨트롤이 겹쳐서 빼냈다.
function MirrorBadge({ status }: { status?: MirrorStatus }) {
  if (!status) return null
  const percent = mirrorPercent(status)
  const title = mirrorTitle(status)
  return (
    <span className={`space-mirror ${status.state}`} role="img" title={title} aria-label={`미러 켜짐. ${title}`}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 0 0-15-6.7L3 8" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 15 6.7l3-2.7" /><path d="M21 21v-5h-5" />
      </svg>
      {status.state === 'syncing' && status.progress?.phase === 'list' && <span className="space-mirror-percent">목록</span>}
      {percent !== null && <span className="space-mirror-percent">{status.progress?.phase === 'check' ? '확인 ' : ''}{percent}%</span>}
    </span>
  )
}

function Spaces() {
  const { spaces, counts, shared, hosts, mirrors } = useStore()
  const addMenu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(localStorage.getItem('spacesOpen') !== '0')
  const [missing, setMissing] = useState(new Set<string>())
  const [target, setTarget] = useState<Space | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const hostMenu = useRef<HTMLDivElement>(null)
  const [hostTarget, setHostTarget] = useState<{ key: string; label: string } | null>(null)
  const current = currentFolder()
  const name = spaces.find((s) => s.path === current)?.name

  // 이 컴퓨터 묶음은 폴더가 있을 때만(원격만 쓰면 빈 묶음을 두지 않는다), 연결한 컴퓨터는 작업 공간이 없어도 묶음을 둔다.
  const local = spaces.filter((s) => !isRemote(s.path))
  const remoteKeys = [...new Set([...connectedHosts().map((h) => h.host), ...spaces.filter((s) => isRemote(s.path)).map((s) => hostOf(s.path))])]
  const groups = [
    ...(local.length || !remoteKeys.length ? [{ key: '', label: '이 컴퓨터', items: local }] : []),
    ...remoteKeys.map((key) => {
      const items = spaces.filter((s) => isRemote(s.path) && hostOf(s.path) === key)
      return { key, label: items[0]?.host ?? hosts[key]?.name ?? connectedHosts().find((h) => h.host === key)?.name ?? key.split('.')[0], items }
    }),
  ]
  const openMenu = (space: Space, x: number, y: number) => {
    setTarget(space)
    const box = menu.current!
    box.style.left = `${Math.min(x, innerWidth - 180)}px`
    box.style.top = `${y}px`
    box.showPopover()
  }
  const forgetWithAsk = async (key: string, label: string) => {
    if (await ask(`${label} 연결을 끊을까요?`, '그 컴퓨터의 작업 공간이 모두 목록에서 빠지고 탭이 닫힙니다. 터미널은 그 컴퓨터에서 계속 돕니다.', '연결 끊기')) forgetHost(key)
  }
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
      {/* 접었을 때만 지금 작업 공간 이름을 붙인다. 펼치면 목록의 강조된 줄이 알려 준다 */}
      <summary><span className="spaces-title">작업 공간{!open && name && ` (${name})`}</span><button id="add-space" className="icon" aria-label="작업 공간 추가" title="작업 공간 추가" onClick={(e) => {
        e.preventDefault()
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
        showMenu(addMenu.current, box.left, box.bottom + 4)
      }}>+</button></summary>
      <div id="space-list">
        {/* 이 컴퓨터, 그다음 연결한 컴퓨터마다 한 묶음(휴대폰과 같다). 연결 상태는 묶음 머리에만 보이고,
            끊긴 동안 작업 공간은 마지막으로 받은 목록을 흐리게 둔다. */}
        {groups.map(({ key, label, items }) => {
          const host = key ? hosts[key] : undefined
          const connected = !key || host?.status === 'connected'
          const failed = !connected && host?.status === 'disconnected' && !!host.error
          const state = !key ? '' : connected ? '연결됨' : failed ? '끊김' : '연결하는 중…'
          return (
            <section key={key || 'local'} className={connected ? 'space-group' : 'space-group offline'} data-host={key || undefined}>
              <h3 onContextMenu={key ? (e) => {
                e.preventDefault()
                setHostTarget({ key, label })
                showMenu(hostMenu.current, e.clientX, e.clientY)
              } : undefined} title={key ? `${key}${host?.via === 'relay' ? ' (릴레이로 연결, 종단 간 암호화)' : host?.via === 'direct' ? ' (Tailscale로 연결)' : ''}${state ? `\n${state}` : ''}` : undefined}>
                <span className="space-group-name">{label}</span>
                {key && <span className={`space-group-dot ${connected ? 'on' : host?.status === 'disconnected' && host.error ? 'error' : ''}`} />}
                {key && <span className="space-group-state">{state}</span>}
              </h3>
              {/* 끊긴 까닭은 잘라 보이지 않고 여기 다 적는다. 다시 연결과 연결 끊기도 키보드로 닿게 버튼으로 둔다 */}
              {failed && (
                <div className="space-offline" role="status">
                  <p>{label}의 Miller Code에 닿지 못했습니다. 그 컴퓨터가 켜져 있고 Miller Code가 실행 중인지 확인하세요. 다시 붙을 때까지 저절로 계속 시도합니다.</p>
                  <p className="tech">{host!.error}</p>
                  <div className="row">
                    <button onClick={() => api.reconnectHost(key).catch(console.error)}>다시 연결</button>
                    <button onClick={() => forgetWithAsk(key, label)}>연결 끊기…</button>
                  </div>
                </div>
              )}
              <ul>
                {items.map((space) => (
                  <li key={space.path}>
                    <button
                      className={[space.path === current && 'active', missing.has(space.path) && 'missing'].filter(Boolean).join(' ')}
                      data-path={space.path}
                      aria-disabled={!connected || undefined}
                      title={isRemote(space.path) ? space.path.slice(space.path.indexOf('/', 9)) : space.path}
                      onClick={() => connected && choose(space)}
                      onContextMenu={(e) => { e.preventDefault(); openMenu(space, e.clientX, e.clientY) }}
                    >
                      <span className="space-name">{space.name}</span>
                      {isRemote(space.path) && <MirrorBadge status={mirrors[space.path]} />}
                      {shared.includes(space.path) && <span className="space-shared" title="원격에 공유 중" aria-label="원격에 공유 중">⇅</span>}
                      {!!counts[space.path]?.decisions && <span className="dot decision" title="결정 필요">결정 {counts[space.path].decisions}</span>}
                      {!!counts[space.path]?.unread && <span className="dot done" title="안 읽은 완료">완료 {counts[space.path].unread}</span>}
                    </button>
                    <button className="icon space-more" aria-label={`${space.name} 메뉴`} title="메뉴" aria-haspopup="menu" onClick={(e) => {
                      const box = e.currentTarget.getBoundingClientRect()
                      openMenu(space, box.left, box.bottom + 4)
                    }}>
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="12.5" cy="8" r="1.3" /></svg>
                    </button>
                    {mirrors[space.path]?.state === 'error' && (
                      <div className="space-error" role="alert">
                        <p>미러를 맞추지 못했습니다. {mirrors[space.path].error}</p>
                        <button onClick={() => api.syncMirror(space.path)}>다시 시도</button>
                      </div>
                    )}
                  </li>
                ))}
                {!items.length && <li className="space-empty">{key ? (connected ? '공유한 작업 공간이 없습니다' : '연결되면 이 컴퓨터의 작업 공간이 보입니다') : '폴더를 더하면 여기 보입니다'}</li>}
              </ul>
            </section>
          )
        })}
      </div>
      {createPortal(
        <div id="space-menu" className="menu" popover="auto" ref={menu}>
          {target && !isRemote(target.path) && <button id="space-reveal" onClick={() => { menu.current!.hidePopover(); api.revealSpace(target.path).catch(console.error) }}>{navigator.platform.startsWith('Mac') ? 'Finder에서 보기' : '폴더 열기'}</button>}
          {target && !isRemote(target.path) && <button id="space-share" onClick={() => { menu.current!.hidePopover(); toggleShare(target) }}>{shared.includes(target.path) ? '원격 공유 끄기' : '원격 공유'}</button>}
          {target && isRemote(target.path) && (mirrors[target.path] ? <>
            <button id="mirror-terminal" onClick={async () => {
              menu.current!.hidePopover()
              if (target.path === current || await openFolder(target)) openMirrorTerminal(target.path).catch(console.error)
            }}>미러에서 터미널 열기</button>
            <button id="mirror-reveal" onClick={() => { menu.current!.hidePopover(); api.revealMirror(target.path) }}>{navigator.platform.startsWith('Mac') ? '미러를 Finder에서 보기' : '미러 폴더 열기'}</button>
            <button id="mirror-sync" onClick={() => { menu.current!.hidePopover(); api.syncMirror(target.path) }}>지금 다시 맞추기</button>
            <button id="mirror-off" onClick={() => { menu.current!.hidePopover(); api.disableMirror(target.path) }}>미러 끄기</button>
          </> : <button id="mirror-on" title="이 컴퓨터의 ~/miller-code 아래에 파일을 받아 두고 호스트에서 바뀐 것만 받아 옵니다. 여기서 고친 것은 호스트에 가지 않고, 작업은 그대로 그 컴퓨터에서 합니다." onClick={() => {
            menu.current!.hidePopover()
            api.enableMirror(target.path, target.host ?? hosts[hostOf(target.path)]?.name).catch(console.error)
          }}>이 컴퓨터에 미러 두기</button>)}
          {/* 원격 공간은 연결한 컴퓨터가 공유한 만큼 보인다. 빼려면 그 컴퓨터 연결을 끊는다. */}
          {target && !isRemote(target.path) && <button id="space-remove" onClick={() => { menu.current!.hidePopover(); removeSpace(target) }}>목록에서 빼기</button>}
          {target && isRemote(target.path) && <button id="space-forget-host" onClick={async () => {
            menu.current!.hidePopover()
            forgetWithAsk(hostOf(target.path), target.host ?? hostOf(target.path))
          }}>이 컴퓨터 연결 끊기</button>}
        </div>,
        document.body,
      )}
      {createPortal(
        <div id="host-menu" className="menu" popover="auto" ref={hostMenu}>
          <button id="host-forget" onClick={async () => {
            hostMenu.current!.hidePopover()
            if (hostTarget) forgetWithAsk(hostTarget.key, hostTarget.label)
          }}>이 컴퓨터 연결 끊기</button>
        </div>,
        document.body,
      )}
      {createPortal(
        <div id="add-space-menu" className="menu" popover="auto" ref={addMenu}>
          <button id="add-local-space" onClick={() => { addMenu.current!.hidePopover(); openFolder() }}>이 컴퓨터의 폴더…</button>
          <button id="add-remote-space" onClick={() => { addMenu.current!.hidePopover(); openRemoteSpace() }}>다른 컴퓨터 연결…</button>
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
