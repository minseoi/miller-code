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

// 원격 공간의 복사본 동기화 켜고 끄기. 꺼짐은 흐린 아이콘, 켜짐은 상태 색(맞음·맞추는 중·끊김/오류)으로 보인다.
// 끄면 맞추기만 멈추고 받아 둔 파일은 남는다. 다시 켜면 같은 폴더를 이어 쓴다.
function MirrorToggle({ space, status, hostName }: { space: Space; status?: MirrorStatus; hostName?: string }) {
  const on = !!status
  const percent = mirrorPercent(status)
  const title = on ? `${mirrorTitle(status)}\n누르면 미러를 끕니다(받아 둔 파일은 남습니다)` : '미러 꺼짐\n누르면 이 컴퓨터의 ~/miller-code 아래에 파일을 받아 두고 호스트에서 바뀐 것만 받아 옵니다. 여기서 고친 것은 호스트에 가지 않습니다'
  const toggle = (e: React.SyntheticEvent) => {
    e.preventDefault()
    e.stopPropagation() // 작업 공간 버튼 안이라 공간 열기로 번지지 않게 한다
    if (on) api.disableMirror(space.path)
    else api.enableMirror(space.path, hostName).catch(console.error)
  }
  return (
    <span
      className={`space-mirror ${on ? status.state : 'off'}`}
      role="switch"
      aria-checked={on}
      tabIndex={0}
      title={title}
      aria-label={`미러. ${title}`}
      onClick={toggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggle(e) }}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 0 0-15-6.7L3 8" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 15 6.7l3-2.7" /><path d="M21 21v-5h-5" />
        {!on && <path d="M4 20 20 4" />}
      </svg>
      {status?.state === 'syncing' && status.progress?.phase === 'list' && <span className="space-mirror-percent">목록</span>}
      {percent !== null && <span className="space-mirror-percent">{status?.progress?.phase === 'check' ? '확인 ' : ''}{percent}%</span>}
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
      <div id="space-list">
        {/* 이 컴퓨터, 그다음 연결한 컴퓨터마다 한 묶음(휴대폰과 같다). 연결 상태는 묶음 머리에만 보이고,
            끊긴 동안 작업 공간은 마지막으로 받은 목록을 흐리게 둔다. */}
        {groups.map(({ key, label, items }) => {
          const host = key ? hosts[key] : undefined
          const connected = !key || host?.status === 'connected'
          const state = !key ? '' : connected ? '연결됨' : host?.status === 'disconnected' && host.error ? `끊김 · ${host.error}` : '연결하는 중…'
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
              <ul>
                {items.map((space) => (
                  <li key={space.path}>
                    <button
                      className={[space.path === current && 'active', missing.has(space.path) && 'missing'].filter(Boolean).join(' ')}
                      data-path={space.path}
                      aria-disabled={!connected || undefined}
                      title={isRemote(space.path) ? space.path.slice(space.path.indexOf('/', 9)) : space.path}
                      onClick={() => connected && choose(space)}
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
                      {isRemote(space.path) && <MirrorToggle space={space} status={mirrors[space.path]} hostName={space.host ?? host?.name} />}
                      {shared.includes(space.path) && <span className="space-shared" title="원격에 공유 중" aria-label="원격에 공유 중">⇅</span>}
                      {!!counts[space.path]?.decisions && <span className="dot decision" title="결정 필요">결정 {counts[space.path].decisions}</span>}
                      {!!counts[space.path]?.unread && <span className="dot done" title="안 읽은 완료">완료 {counts[space.path].unread}</span>}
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
            const name = target.host ?? hostOf(target.path)
            if (await ask(`${name} 연결을 끊을까요?`, '그 컴퓨터의 작업 공간이 모두 목록에서 빠지고 탭이 닫힙니다. 터미널은 그 컴퓨터에서 계속 돕니다.', '끊기')) forgetHost(hostOf(target.path))
          }}>이 컴퓨터 연결 끊기</button>}
        </div>,
        document.body,
      )}
      {createPortal(
        <div id="host-menu" className="menu" popover="auto" ref={hostMenu}>
          <button id="host-forget" onClick={async () => {
            hostMenu.current!.hidePopover()
            if (hostTarget && await ask(`${hostTarget.label} 연결을 끊을까요?`, '그 컴퓨터의 작업 공간이 모두 목록에서 빠지고 탭이 닫힙니다. 터미널은 그 컴퓨터에서 계속 돕니다.', '끊기')) forgetHost(hostTarget.key)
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
