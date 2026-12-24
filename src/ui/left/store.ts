// 왼쪽 사이드바가 같이 쓰는 값: 세션 목록, 작업 공간 목록과 배지 수, 지금 보는 화면(세션 목록·보드)
import { useSyncExternalStore } from 'react'
import { api, type Epic, type HostStatus, type MirrorStatus, type Session, type Space, type SpaceCounts } from '../api'
import { changed, folder, tabs } from '../workspace'

type State = {
  sessions: Session[]
  epics: Epic[]
  message: string
  spaces: Space[]
  counts: Record<string, SpaceCounts>
  shared: string[] // 원격에 공유한 이 컴퓨터의 작업 공간
  hosts: Record<string, HostStatus> // 원격 공간의 호스트 연결 상태
  mirrors: Record<string, MirrorStatus> // 이 컴퓨터에 복사본을 둔 원격 공간
  board: { id: string; title: string } | null // 보드를 연 세션
}
let state: State = { sessions: [], epics: [], message: '', spaces: [], counts: {}, shared: [], hosts: {}, mirrors: {}, board: null }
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
  if (!folder()) return
  const current = ++request
  let list = null
  try {
    list = await api.listSessions()
  } catch (err) {
    console.error(err)
  }
  if (current !== request) return // 더 최근 요청이 있음
  if (list) {
    for (const [id, t] of tabs) {
      t.session = list.tabs[id]?.session ?? null
      t.sessionTitle = list.tabs[id]?.title ?? null
    }
    changed()
  }
  set({ sessions: list?.sessions ?? [], epics: list?.epics ?? [], message: list ? '' : '세션 목록을 읽지 못했습니다.' })
  refreshCounts()
}
setInterval(refreshSessions, 5000)

export const openBoard = (board: State['board']) => set({ board })

// 폴더를 열거나 바꾸면 세션 목록부터 다시 보여 준다.
export function showSessions() {
  set({ board: null, sessions: [], epics: [] })
  refreshSessions()
}
export function refreshSpaces() {
  set({ spaces: savedSpaces() })
  refreshCounts()
  refreshShared()
}
export async function refreshShared() {
  const host = await api.getHost().catch(() => null)
  if (host) set({ shared: host.shared })
}
export async function toggleShare(space: Space) {
  await api.share(space.path, !state.shared.includes(space.path))
  await refreshShared()
}
refreshShared()
api.hostStatus().then((hosts: Record<string, HostStatus>) => set({ hosts: { ...hosts, ...state.hosts } }))
api.onHostStatus((host: string, status: HostStatus) => {
  set({ hosts: { ...state.hosts, [host]: status } })
  if (status.status === 'connected') { refreshCounts(); if (folder()?.startsWith('miller://')) refreshSessions() }
})
api.mirrors().then((mirrors: Record<string, MirrorStatus>) => set({ mirrors: { ...mirrors, ...state.mirrors } }))
api.onMirrorStatus((space: string, status: MirrorStatus | null) => {
  const mirrors = { ...state.mirrors }
  if (status) mirrors[space] = status
  else delete mirrors[space]
  set({ mirrors })
})
state.spaces = savedSpaces()
