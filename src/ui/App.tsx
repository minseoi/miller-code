// 데스크톱 화면 전체: 사이드바·탭·터미널, 하단바, 플로팅 창, 대화상자
import { useEffect, useState } from 'react'
import { api, hostOf, isRemote } from './api'
import { Dialogs, openDiagnostics, openSettings } from './dialogs'
import { Sidebar } from './left/Sidebar'
import { useStore } from './left/store'
import { RightSidebar, ToggleRight } from './right/RightSidebar'
import { Float, OpenFloat, Panes, TabBar, TabMenu, TextBars, WebBars } from './Tabs'
import {
  activeId, areas, confirmClose, newClaude, newTab, newText, newWeb, folder, openFolder, recentFolders, saveText, tabs, useWorkspace,
} from './workspace'

api.onCommand((name: string) => {
  if (document.querySelector('dialog[open]')) return
  if (name === 'open-folder') openFolder()
  else if (name === 'settings') openSettings()
  else if (!folder()) return
  else if (name === 'new-tab') {
    const id = activeId()
    if (id !== null && tabs.get(id)?.area === 'float') newTab({ area: 'float' })
    else newClaude()
  }
  else if (name === 'save') saveText()
  else if (name === 'close-tab') confirmClose(activeId())
})
// 켜면 마지막으로 연 작업 폴더를 연다. 없어졌으면 그다음 폴더를 연다.
addEventListener('load', async () => {
  for (const recent of recentFolders()) if (await openFolder(recent)) return
})

const gigabytes = (bytes: number) => (bytes / 1024 ** 3).toFixed(1)
type Usage = { cpu: number; memoryUsed: number; memoryTotal: number }

function UsageText({ id, label, usage, title }: { id: string; label: string; usage: Usage; title: string }) {
  return (
    <span id={id} className="usage" title={title}>
      {label && <span className="usage-label">{label}</span>}
      <span>CPU {Math.round(usage.cpu * 100)}%</span>
      <span>RAM {gigabytes(usage.memoryUsed)} / {gigabytes(usage.memoryTotal)} GB</span>
    </span>
  )
}

function updateTitle(code: boolean, release: { ready: boolean; manual: boolean } | null) {
  if (release?.manual) return '릴리스 페이지에서 새 버전을 받아 설치하세요'
  if (release) return release.ready ? '설치하고 다시 켭니다. 실행 중인 터미널은 닫힙니다' : '새 버전을 받고 있습니다'
  return code ? '실행 중인 작업은 중단됩니다' : '지금이 최신 버전입니다'
}

function Footer() {
  const [usage, setUsage] = useState<Usage | null>(null)
  // 원격 작업 공간을 보는 동안은 그 호스트의 값도 앞에 붙인다. 끊겼으면 보이지 않는다.
  const [remote, setRemote] = useState<{ host: string; usage: Usage } | null>(null)
  // 호스트 주소(relay:… 나 tailnet 주소) 말고 사이드바와 같은 기기 이름으로 보인다.
  const { spaces, hosts } = useStore()
  const hostName = (host: string) => spaces.find((s) => s.host && isRemote(s.path) && hostOf(s.path) === host)?.host ?? hosts[host]?.name ?? host.split('.')[0]
  // 소스에서 돌릴 때는 코드가 바뀌면(code), 설치판은 GitHub Releases에 새 버전이 나오면(release) 알린다.
  const [code, setCode] = useState(false)
  const [release, setRelease] = useState<{ version: string; ready: boolean; manual: boolean } | null>(null)
  const update = code || !!release
  const [version, setVersion] = useState('')
  useEffect(() => { api.appVersion().then(setVersion, () => {}) }, [])
  useEffect(() => {
    const load = async () => {
      const space = folder()
      const host = isRemote(space) ? hostOf(space!) : null
      // 지금 보는 작업 공간이 도는 컴퓨터의 것만 보인다. 원격이면 이 컴퓨터 것은 빼고, 끊겼으면 비운다.
      if (host) {
        const far = await api.hostUsage(host)
        setUsage(null)
        setRemote(far ? { host, usage: far } : null)
      } else {
        setUsage(await api.usage())
        setRemote(null)
      }
    }
    load()
    const timer = setInterval(load, 2000)
    api.onCodeChanged(() => setCode(true))
    api.getUpdate().then(setRelease)
    api.onUpdate(setRelease)
    return () => clearInterval(timer)
  }, [])
  return (
    <footer>
      <div id="tools">
        <button id="open-settings" className="icon" aria-label="설정" title="설정" onClick={openSettings}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="M10.3 3h3.4l.5 2.6 1.9 1.1 2.5-.9 1.7 2.9-2 1.8v2.2l2 1.8-1.7 2.9-2.5-.9-1.9 1.1-.5 2.6h-3.4l-.5-2.6-1.9-1.1-2.5.9-1.7-2.9 2-1.8v-2.2l-2-1.8 1.7-2.9 2.5.9 1.9-1.1z" /><circle cx="12" cy="11.6" r="3" /></svg>
        </button>
        <button id="open-help" className={update ? 'icon update' : 'icon'} aria-label="도움말" title={update ? '도움말 (새 버전 있음)' : '도움말'} popoverTarget="help-menu">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" aria-hidden="true"><circle cx="8" cy="8" r="6.5" /><path d="M6.2 6.3a1.8 1.8 0 1 1 2.7 1.6c-.6.35-.9.7-.9 1.3" /><path d="M8 11.4v.01" strokeWidth="1.6" /></svg>
        </button>
      </div>
      {/* 맨 위는 지금 버전(누를 수 없음). 새 버전이 있을 때만 업데이트 항목이 생긴다. */}
      <div id="help-menu" className="menu" popover="auto">
        <p className="menu-note">Miller Code {version && `v${version}`}{!update && ' · 최신'}</p>
        {update && (
          <button id="apply-update" title={updateTitle(code, release)} disabled={!code && !(release && (release.ready || release.manual))} onClick={() => api.relaunch()}>
            {release ? (release.manual ? `v${release.version} 내려받기` : release.ready ? `v${release.version} 설치하고 다시 켜기` : `v${release.version} 받는 중…`) : '새 버전으로 다시 켜기'}
          </button>
        )}
        <hr />
        <button id="open-diagnostics" onClick={(e) => { (e.currentTarget.parentElement as HTMLElement).hidePopover(); openDiagnostics() }}>진단 기록…</button>
      </div>
      {remote && <UsageText id="usage-remote" label={hostName(remote.host)} usage={remote.usage} title={`${hostName(remote.host)}의 CPU·메모리`} />}
      {usage && <UsageText id="usage-local" label="" usage={usage} title="이 컴퓨터의 CPU·메모리" />}
    </footer>
  )
}

function NewMenu() {
  const run = (e: React.MouseEvent, open: () => unknown) => { (e.currentTarget.parentElement as HTMLElement).hidePopover(); open() }
  return (
    <div id="new-menu" className="menu" popover="auto">
      <button id="new-terminal" onClick={(e) => run(e, () => newTab())}>터미널</button>
      <button id="new-claude" onClick={(e) => run(e, () => newClaude())}>Claude</button>
      <button id="new-text" onClick={(e) => run(e, () => newText())}>텍스트</button>
      <button id="new-web" title="개발 서버 같은 웹 페이지를 탭으로 엽니다" onClick={(e) => run(e, () => newWeb())}>웹</button>
    </div>
  )
}

// 파일 트리가 쓰는 아이콘
const Icons = () => (
  <svg style={{ display: 'none' }}>
    <symbol id="icon-folder" viewBox="0 0 16 16"><path d="M1.5 4.2c0-.7.5-1.2 1.2-1.2h3.2l1.6 1.8h5.8c.7 0 1.2.5 1.2 1.2v6c0 .7-.5 1.2-1.2 1.2H2.7c-.7 0-1.2-.5-1.2-1.2z" /></symbol>
    <symbol id="icon-folder-open" viewBox="0 0 16 16"><path d="M1.8 12.6V4.2c0-.7.5-1.2 1.2-1.2h2.9l1.6 1.8h4.7c.7 0 1.2.5 1.2 1.2v1M1.8 12.6l1.7-4.8c.2-.5.6-.8 1.1-.8h9.6c.5 0 .8.5.6 1l-1.5 4.4c-.2.5-.6.8-1.1.8H2.3c-.3 0-.6-.3-.5-.6z" /></symbol>
    <symbol id="icon-file" viewBox="0 0 16 16"><path d="M3.5 2.7c0-.7.5-1.2 1.2-1.2h4.5l3.3 3.3v8.5c0 .7-.5 1.2-1.2 1.2H4.7c-.7 0-1.2-.5-1.2-1.2zM9 1.7V5h3.3" /></symbol>
  </svg>
)

export function App() {
  useWorkspace()
  return (
    <>
      <div id="workspace">
        <div id="brand"><span>Miller Code</span></div>
        <ToggleRight />
        <div id="body">
          <Sidebar />
          <div id="main">
            <header>
              <TabBar area="main" />
              <button id="new-tab" hidden={!folder()} className="icon new-tab" aria-label="새 탭" title="새 탭" popoverTarget="new-menu">+</button>
            </header>
            <NewMenu />
            <Panes area="main">
              {folder() ? <p id="no-terminal" hidden={areas.main.active !== null}>열린 탭이 없습니다.</p> : (
                <div id="empty">
                  <img src="../assets/icon.png" alt="" width="96" height="96" />
                  <p>작업 공간을 열어 시작하세요</p>
                  <button id="open-folder" className="primary" onClick={() => openFolder()}>작업 공간 열기</button>
                </div>
              )}
              <OpenFloat />
            </Panes>
          </div>
          <RightSidebar />
        </div>
        <Footer />
      </div>
      <Float />
      <TabMenu />
      <TextBars />
      <WebBars />
      <Icons />
      <Dialogs />
    </>
  )
}
