// 데스크톱 화면
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { showBoard } from './left/Board'
import { refreshSessions } from './left/store'
import './remote'
import { refreshFiles, refreshGit } from './right/RightSidebar'
import { areas, newTab, newText, recentFolders, renameTab, saveText, tabs } from './workspace'

// 시작하자마자 폴더를 열 수 있게 첫 화면은 바로 그린다.
flushSync(() => createRoot(document.getElementById('root')!).render(<App />))

// 테스트가 화면 안의 값을 읽고 부른다.
Object.assign(window, {
  $: (id: string) => document.getElementById(id),
  tabs, areas, newTab, newText, saveText, renameTab, recentFolders, refreshSessions, refreshGit, refreshFiles, showBoard,
})
