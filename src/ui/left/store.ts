// 왼쪽 사이드바가 같이 쓰는 값: 세션 목록, 작업 공간 목록과 배지 수, 지금 보는 화면(세션 목록·보드)
import { useSyncExternalStore } from 'react'
import { api, hostOf, isRemote, type Epic, type HostStatus, type MirrorStatus, type Session, type Space, type SpaceCounts } from '../api'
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

// ── 연결한 다른 컴퓨터 ── 휴대폰처럼 컴퓨터를 먼저 연결하면, 그 컴퓨터가 공유한 작업 공간이 모두 목록에 뜬다.
// 그 컴퓨터에서 공유를 켜거나 끄면 목록도 따라간다. 끊긴 동안에는 마지막으로 본 목록을 그대로 둔다.
export type ConnectedHost = { host: string; name?: string }
export function connectedHosts(): ConnectedHost[] {
  const saved = localStorage.getItem('hosts')
  if (saved) return JSON.parse(saved)
  // 예전처럼 작업 공간을 하나씩 더해 두었으면 그 컴퓨터들을 연결한 것으로 옮긴다.
  const hosts = [...new Set(savedSpaces().filter((s) => isRemote(s.path)).map((s) => hostOf(s.path)))].map((host) => ({ host }))
  localStorage.setItem('hosts', JSON.stringify(hosts))
  return hosts
}
export function connectHost(host: string, name?: string) {
  localStorage.setItem('hosts', JSON.stringify([...connectedHosts().filter((h) => h.host !== host), { host, name }]))
  set({}) // 연결한 컴퓨터 목록은 localStorage에 있다. 작업 공간이 없는 컴퓨터라도 묶음·설정 목록이 바로 다시 그려지게 알린다
  return syncHostSpaces()
}
export async function forgetHost(host: string) {
  localStorage.setItem('hosts', JSON.stringify(connectedHosts().filter((h) => h.host !== host)))
  set({})
  await syncHostSpaces()
}
// 목록에서 빠지는 원격 공간의 탭을 닫는다(workspace가 채운다. 서로 불러 순환하지 않게).
let dropSpace: (space: Space) => Promise<void> = async () => {}
export const onDropSpace = (fn: typeof dropSpace) => { dropSpace = fn }

let syncing: Promise<void> | null = null
let again = false
export function syncHostSpaces(): Promise<void> {
  if (syncing) { again = true; return syncing }
  syncing = (async () => {
    const hosts = connectedHosts()
    const lists = await Promise.all(hosts.map((h) => api.hostSpaces(h.host).catch(() => null) as Promise<Space[] | null>))
    const before = savedSpaces()
    const remote = hosts.flatMap((h, i) => lists[i] ?? before.filter((s) => isRemote(s.path) && hostOf(s.path) === h.host))
    // 이미 목록에 있던 공간은 자리를 지키고, 새로 공유된 공간은 뒤에 붙는다.
    const kept = before.flatMap((s) => (isRemote(s.path) ? remote.filter((r) => r.path === s.path) : [s])) // 이름은 호스트가 준 최신으로
    const next = [...kept, ...remote.filter((r) => !kept.some((s) => s.path === r.path))]
    const dropped = before.filter((s) => !next.some((n) => n.path === s.path))
    if (JSON.stringify(next) !== JSON.stringify(before)) {
      localStorage.setItem('spaces', JSON.stringify(next))
      set({ spaces: next })
      refreshCounts()
    }
    for (const space of dropped) await dropSpace(space)
  })().finally(() => {
    syncing = null
    if (again) { again = false; syncHostSpaces() }
  })
  return syncing
}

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
  syncHostSpaces()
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
  if (status.status === 'connected') { syncHostSpaces(); refreshCounts(); if (folder()?.startsWith('miller://')) refreshSessions() }
})
// 호스트가 바뀌었다고 알리면(공유를 켜고 끈 것도) 그 컴퓨터의 작업 공간 목록을 다시 받는다. 한 번에 여러 번 오니 잠깐 모은다.
let hostTimer: ReturnType<typeof setTimeout> | undefined
api.onBoardsChanged(() => { clearTimeout(hostTimer); hostTimer = setTimeout(syncHostSpaces, 500) })
api.mirrors().then((mirrors: Record<string, MirrorStatus>) => set({ mirrors: { ...mirrors, ...state.mirrors } }))
api.onMirrorStatus((space: string, status: MirrorStatus | null) => {
  const mirrors = { ...state.mirrors }
  if (status) mirrors[space] = status
  else delete mirrors[space]
  set({ mirrors })
})
state.spaces = savedSpaces()
syncHostSpaces()
