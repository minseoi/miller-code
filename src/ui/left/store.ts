// 왼쪽 사이드바가 같이 쓰는 값: 세션 목록, 작업 공간 목록과 배지 수, 지금 보는 화면(세션 목록·보드)
import { useSyncExternalStore } from 'react'
import { api, type Epic, type Session, type Space, type SpaceCounts } from '../api'
import { expose, legacy } from '../legacy'

type State = {
  sessions: Session[]
  epics: Epic[]
  message: string
  spaces: Space[]
  counts: Record<string, SpaceCounts>
  board: { id: string; title: string } | null // 보드를 연 세션
  version: number // 폴더를 열거나 바꾸면 늘어난다
}
let state: State = { sessions: [], epics: [], message: '', spaces: [], counts: {}, board: null, version: 0 }
const listeners = new Set<() => void>()
const set = (change: Partial<State>) => {
  state = { ...state, ...change }
  for (const fn of listeners) fn()
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const useStore = () => useSyncExternalStore(subscribe, () => state)
export const getState = () => state

const savedSpaces = (): Space[] => JSON.parse(localStorage.getItem('spaces') ?? '[]')

export async function refreshCounts() {
  const list = savedSpaces()
  const counts = await api.spaceCounts(list.map((s) => s.path)).catch(() => [])
  set({ counts: Object.fromEntries(list.flatMap((s, i) => (counts[i] ? [[s.path, counts[i]]] : []))) })
}

let request = 0
export async function refreshSessions() {
  if (document.getElementById('workspace')!.hidden) return
  const current = ++request
  let list = null
  try {
    list = await api.listSessions()
  } catch (err) {
    console.error(err)
  }
  if (current !== request) return // 더 최근 요청이 있음
  if (list) {
    for (const [id, t] of legacy.tabs()) {
      t.session = list.tabs[id]?.session ?? null
      t.sessionTitle = list.tabs[id]?.title ?? null
      legacy.showTitle(t)
    }
  }
  set({ sessions: list?.sessions ?? [], epics: list?.epics ?? [], message: list ? '' : '세션 목록을 읽지 못했습니다.' })
  refreshCounts()
}
setInterval(refreshSessions, 5000)

export const openBoard = (board: State['board']) => set({ board })

// 옛 코드가 폴더를 열거나 목록을 바꾼 뒤 부른다.
expose({
  refreshSessions,
  showSessions: () => { set({ board: null, sessions: [], epics: [], version: state.version + 1 }); refreshSessions() },
  refreshSpaces: () => { set({ spaces: savedSpaces() }); refreshCounts() },
})
state.spaces = savedSpaces()
