// 오른쪽 사이드바: 파일, 변경, 그래프 탭
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { expose, legacy } from '../legacy'
import { refresh } from '../refresh'
import { Files } from './Files'
import { Changes, Graph } from './Git'
import { useGit } from './useGit'

const TABS = [['files', '파일'], ['git', '변경'], ['graph', '그래프']] as const
type Tab = (typeof TABS)[number][0]
// 옛 코드가 폴더를 열거나 바꾼 뒤 부른다. 첫 화면을 그리기 전에도 부를 수 있어 미리 내놓는다.
let rerender = () => {}
expose({
  refreshGit: () => { rerender(); refresh('git') },
  refreshFiles: () => { rerender(); refresh('files') },
})

const savedTab = (): Tab => TABS.find(([name]) => name === localStorage.getItem('rightTab'))?.[0] ?? 'files'

// ponytail: 옆 칸(#main)과 바깥 틀은 아직 옛 HTML이라, 자리(#right, #workspace)에 그려 넣는다. 틀까지 옮기면 직접 그린다.
export function RightSidebar() {
  const [open, setOpen] = useState(localStorage.getItem('rightOpen') === '1')
  const [chosen, setChosen] = useState(savedTab)
  const [, setVisible] = useState(0) // 작업 화면이 보이거나 폴더가 바뀌면 다시 그린다
  const aside = document.getElementById('right')!
  const resizer = useRef<HTMLDivElement>(null)
  const ready = open && !document.getElementById('workspace')!.hidden && !!legacy.folder()
  const git = useGit(ready)
  // 저장소가 아니면 변경·그래프 탭을 숨기고 파일 탭을 보여 준다. 고른 탭은 기억해 두었다가 저장소로 돌아오면 다시 연다.
  const shown = git.repo ? chosen : 'files'

  useLayoutEffect(() => { aside.hidden = !open }, [aside, open])
  useEffect(() => { legacy.makeResizable(resizer.current!, aside, 'rightWidth', (x) => innerWidth - x) }, [aside])
  useEffect(() => { rerender = () => setVisible((n) => n + 1) }, [])

  const toggle = () => {
    localStorage.setItem('rightOpen', open ? '' : '1')
    setOpen(!open)
  }
  const choose = (tab: Tab) => {
    localStorage.setItem('rightTab', tab)
    setChosen(tab)
  }

  return (
    <>
      {createPortal(
        <button id="toggle-right" className="icon" aria-label="오른쪽 사이드바" title="오른쪽 사이드바 열기/닫기" aria-expanded={open} aria-controls="right" onClick={toggle}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M10 2.5v11" /></svg>
        </button>,
        document.getElementById('workspace')!,
      )}
      {createPortal(
        <>
          <div id="right-resizer" className="resizer" role="separator" aria-orientation="vertical" aria-label="오른쪽 사이드바 너비 조절" tabIndex={0} ref={resizer} />
          <div className="side-tabs" role="tablist">
            {TABS.map(([name, label]) => (
              <button key={name} id={`${name}-tab`} role="tab" aria-controls={name} aria-selected={shown === name} hidden={name !== 'files' && !git.repo} onClick={() => choose(name)}>{label}</button>
            ))}
          </div>
          <Files active={ready && shown === 'files'} shown={shown === 'files'} />
          <Changes git={git} shown={shown === 'git'} />
          <Graph git={git} shown={shown === 'graph'} />
        </>,
        aside,
      )}
    </>
  )
}
