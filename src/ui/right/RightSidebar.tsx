// 오른쪽 사이드바: 파일, 변경, 그래프 탭
import { useEffect, useRef, useState } from 'react'
import { changed, folder as currentFolder } from '../workspace'
import { makeResizable } from '../resizable'
import { refresh } from '../refresh'
import { Files } from './Files'
import { Changes, Graph } from './Git'
import { useGit } from './useGit'

const TABS = [['files', '파일'], ['git', '변경'], ['graph', '그래프']] as const
type Tab = (typeof TABS)[number][0]
export const refreshGit = () => refresh('git')
export const refreshFiles = () => refresh('files')
let open = localStorage.getItem('rightOpen') === '1'

const savedTab = (): Tab => TABS.find(([name]) => name === localStorage.getItem('rightTab'))?.[0] ?? 'files'

export function ToggleRight() {
  const toggle = () => {
    open = !open
    localStorage.setItem('rightOpen', open ? '1' : '')
    changed()
  }
  return (
    <button id="toggle-right" hidden={!currentFolder()} className="icon" aria-label="오른쪽 사이드바" title="오른쪽 사이드바 열기/닫기" aria-expanded={open} aria-controls="right" onClick={toggle}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M10 2.5v11" /></svg>
    </button>
  )
}

export function RightSidebar() {
  const [chosen, setChosen] = useState(savedTab)
  const aside = useRef<HTMLElement>(null)
  const resizer = useRef<HTMLDivElement>(null)
  const ready = open && !!currentFolder()
  const git = useGit(ready)
  // 작업 폴더가 없으면 사이드바째 숨긴다.
  // 저장소가 아니면 변경·그래프 탭을 숨기고 파일 탭을 보여 준다. 고른 탭은 기억해 두었다가 저장소로 돌아오면 다시 연다.
  const shown = git.repo ? chosen : 'files'
  useEffect(() => { makeResizable(resizer.current!, aside.current!, 'rightWidth', (x) => innerWidth - x) }, [])

  const choose = (tab: Tab) => {
    localStorage.setItem('rightTab', tab)
    setChosen(tab)
  }

  return (
    <aside id="right" aria-label="오른쪽 사이드바" hidden={!ready} ref={aside}>
      <div id="right-resizer" className="resizer" role="separator" aria-orientation="vertical" aria-label="오른쪽 사이드바 너비 조절" tabIndex={0} ref={resizer} />
      <div className="side-tabs" role="tablist">
        {TABS.map(([name, label]) => (
          <button key={name} id={`${name}-tab`} role="tab" aria-controls={name} aria-selected={shown === name} hidden={name !== 'files' && !git.repo} onClick={() => choose(name)}>{label}</button>
        ))}
      </div>
      <Files active={ready && shown === 'files'} shown={shown === 'files'} />
      <Changes git={git} shown={shown === 'git'} />
      <Graph git={git} shown={shown === 'graph'} />
    </aside>
  )
}
