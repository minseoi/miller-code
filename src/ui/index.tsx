// 데스크톱 화면. 옛 화면 코드(renderer.js 등)에서 한 부분씩 옮겨 오는 중이다.
import { createRoot } from 'react-dom/client'
import { Dialogs } from './dialogs'
import { Sidebar } from './left/Sidebar'
import { RightSidebar } from './right/RightSidebar'

const root = document.createElement('div')
root.id = 'ui-root'
document.body.append(root)
createRoot(root).render(<><Sidebar /><RightSidebar /><Dialogs /></>)
