// 데스크톱 화면
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { showBoard } from './left/Board'
import { refreshSessions } from './left/store'
import { refreshFiles, refreshGit } from './right/RightSidebar'
import { areas, newTab, newText, recentFolders, renameTab, saveText, tabs } from './workspace'

// macOS는 창 버튼이 화면 안에 떠서 탭·사이드바가 제목 표시줄 자리까지 올라간다.
// Windows·Linux는 창 버튼 줄을 따로 두고 그 밑에서 화면을 시작한다(style.css의 [data-frame="bar"]).
document.documentElement.dataset.frame = navigator.platform.startsWith('Mac') ? 'inset' : 'bar'

// 창에서 난 오류도 진단 기록에 남긴다(도움말 › 진단 기록).
addEventListener('error', (e) => { window.millerCode.addDiag?.(`${e.message}${e.filename ? ` (${e.filename.split('/').pop()}:${e.lineno})` : ''}`) })
addEventListener('unhandledrejection', (e) => { window.millerCode.addDiag?.(`처리 안 된 실패: ${e.reason instanceof Error ? e.reason.message : String(e.reason)}`) })

flushSync(() => createRoot(document.getElementById('root')!).render(<App />))

// 테스트가 화면 안의 값을 읽고 부른다.
Object.assign(window, {
  $: (id: string) => document.getElementById(id),
  tabs, areas, newTab, newText, saveText, renameTab, recentFolders, refreshSessions, refreshGit, refreshFiles, showBoard,
})
