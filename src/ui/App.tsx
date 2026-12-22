// 데스크톱 화면 전체: 첫 화면, 작업 화면(사이드바·탭·터미널), 하단바, 플로팅 창, 대화상자
import { useEffect, useState } from 'react'
import { api } from './api'
import { Dialogs, openSettings } from './dialogs'
import { Sidebar } from './left/Sidebar'
import { RightSidebar, ToggleRight } from './right/RightSidebar'
import { Float, OpenFloat, Panes, TabBar, TabMenu, TextBars } from './Tabs'
import {
  activeId, areas, confirmClose, newClaude, newTab, newText, openFolder, recentFolders, saveText, tabs, useWorkspace, welcomeError, workspaceShown,
} from './workspace'

api.onCommand((name: string) => {
  if (document.querySelector('dialog[open]')) return
  if (name === 'open-folder') openFolder()
  else if (name === 'settings') openSettings()
  else if (!workspaceShown()) return
  else if (name === 'new-tab') {
    const id = activeId()
    if (id !== null && tabs.get(id)?.area === 'float') newTab({ area: 'float' })
    else newClaude()
  }
  else if (name === 'save') saveText()
  else if (name === 'close-tab') confirmClose(activeId())
})
if (location.hash === '#reopen' && recentFolders().length) addEventListener('load', () => openFolder(recentFolders()[0]))

function Welcome() {
  const recent = recentFolders()
  return (
    <main id="welcome" hidden={workspaceShown()}>
      <h1>작업 폴더를 열어 시작하세요</h1>
      <button id="welcome-open" className="primary" onClick={() => openFolder()}>작업 폴더 열기</button>
      <p id="welcome-error" role="alert" hidden={!welcomeError}>{welcomeError}</p>
      <section id="recent" hidden={!recent.length}>
        <h2>최근 작업 폴더</h2>
        <ul id="recent-list">
          {recent.map((folder) => (
            <li key={folder.path}>
              <button title={folder.path} onClick={() => openFolder(folder)}><span>{folder.name}</span><span className="path">{folder.path}</span></button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}

const gigabytes = (bytes: number) => (bytes / 1024 ** 3).toFixed(1)

function Footer() {
  const [usage, setUsage] = useState<{ cpu: number; memoryUsed: number; memoryTotal: number } | null>(null)
  const [update, setUpdate] = useState(false)
  useEffect(() => {
    const load = async () => setUsage(await api.usage())
    load()
    const timer = setInterval(load, 2000)
    api.onCodeChanged(() => setUpdate(true))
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
      <div id="help-menu" className="menu" popover="auto">
        <button id="apply-update" title={update ? '실행 중인 작업은 중단됩니다' : '지금이 최신 버전입니다'} disabled={!update} onClick={() => api.relaunch()}>새 버전으로 업데이트</button>
      </div>
      <span id="usage-cpu">{usage && `CPU ${Math.round(usage.cpu * 100)}%`}</span>
      <span id="usage-memory">{usage && `RAM ${gigabytes(usage.memoryUsed)} / ${gigabytes(usage.memoryTotal)} GB`}</span>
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
      <Welcome />
      <div id="workspace" hidden={!workspaceShown()}>
        <div id="brand"><span>Miller Code</span></div>
        <ToggleRight />
        <div id="body">
          <Sidebar />
          <div id="main">
            <header>
              <TabBar area="main" />
              <button id="new-tab" className="icon new-tab" aria-label="새 탭" title="새 탭" popoverTarget="new-menu">+</button>
            </header>
            <NewMenu />
            <Panes area="main">
              <p id="no-terminal" hidden={areas.main.active !== null}>열린 탭이 없습니다.</p>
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
      <Icons />
      <Dialogs />
    </>
  )
}
