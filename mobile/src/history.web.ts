// 알림을 눌러 카드 화면이 바로 열리면 기록에 그 화면 하나뿐이라, 아이폰에서 왼쪽 끝을 밀어 뒤로 가는
// 동작(브라우저 기록 뒤로)이 아무 데도 가지 않는다. 처음 연 화면이 깊은 화면이면 첫 화면부터 위 단계 화면들
// (첫 화면 → 작업 공간 → 보드)을 라우터로 차례로 열어 쌓는다. 그러면 밀 때마다 평소처럼 한 단계씩 올라간다.
// 기록을 직접 꾸미면(pushState) 라우터가 모르는 기록이 생겨, 밀어서 돌아갈 때 빈 화면이 된다. 꼭 라우터로 연다.
import { router } from 'expo-router'
import { useEffect } from 'react'
import { diag } from './diag'

const base = (process.env.EXPO_BASE_URL ?? '').replace(/\/+$/, '')

// 주소(기준 경로 뺀 것)의 위 단계 화면들. 맨 앞이 첫 화면이다.
export function parentsOf(pathname: string, search: string): string[] {
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : pathname
  const parts = rest.split('/').filter(Boolean).map(decodeURIComponent)
  const q = new URLSearchParams(search)
  const host = q.get('host') ?? ''
  const space = q.get('space') ?? ''
  const at = (path: string, params?: Record<string, string>) => path + (params ? '?' + new URLSearchParams(params) : '')
  const spaceUrl = (extra: Record<string, string> = {}) => at('/space', { host, path: space, name: space.slice(space.replace(/\/+$/, '').lastIndexOf('/') + 1), ...extra })
  if (!parts.length) return []
  if (parts[0] === 'space') return ['/']
  if (parts[0] === 'settings') return parts.length > 1 ? ['/', '/settings'] : ['/']
  if (parts[0] === 'file') return host && space ? ['/', spaceUrl({ view: 'files' })] : ['/']
  if (!host || !space) return ['/']
  if (parts.length === 1) return ['/', spaceUrl()]
  return ['/', spaceUrl(), at('/' + encodeURIComponent(parts[0]), { host, space })]
}

// 아이폰에서 알림을 누르면(진단 기록으로 확인):
// - 앱이 백그라운드에 있어도 서비스 워커에게는 창이 없다고 나와 늘 새로 연다. 첫 화면('/') 문서가 먼저 하나 생기기도 한다.
// - 사용자가 손대지 않은 동안 코드로 쌓은 기록은 밀어서 뒤로가기에서 건너뛴다(사파리의 뒤로가기 가로채기 막기).
//   손댄 순간(누르기·스크롤의 손 뗌) 안에서 쌓은 기록은 건너뛰지 않는다.
// 그래서 1) 열 때 첫 화면 → 작업 공간 → 보드 → 카드를 쌓아 두고(라우터가 이 순서를 안다),
// 2) 사용자가 카드 화면을 처음 만지는 순간 같은 기록들을 그 손길 안에서 한 번 더 쌓는다. 이제 뒤로가기는 보드, 작업 공간,
//    첫 화면 순서로 간다. 같은 화면 id를 다시 쓰므로 라우터도 어느 화면인지 안다.
// 3) 만지기 전에 뒤로 가서 건너뛰어 첫 화면에 닿으면, 열 때 기억해 둔 보드로 바꿔 보인다.
const fresh = () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type !== 'back_forward'
const here = () => (location.pathname.startsWith(base) ? location.pathname.slice(base.length) : location.pathname) || '/'
let pending: string[] | null = typeof window !== 'undefined' && fresh()
  ? (() => {
      const parents = parentsOf(location.pathname, location.search)
      return parents.length ? [...parents, here() + location.search] : null
    })()
  : null

// 알림으로 카드를 열며 기억해 두는 보드. 만지기 전에 뒤로 가 첫 화면에 닿으면 이 보드로 바꾼다.
const BOARD_KEY = 'miller-back-to'
const BACK_TO_FOR = 10 * 60_000
function rememberBack(path: string) {
  try { localStorage.setItem(BOARD_KEY, JSON.stringify({ path, at: Date.now() })) } catch {}
}
const forgetBack = () => { try { localStorage.removeItem(BOARD_KEY) } catch {} }
function backToRemembered() {
  if (here() !== '/') return
  let saved: { path: string; at: number } | null = null
  try { saved = JSON.parse(localStorage.getItem(BOARD_KEY) ?? 'null') } catch {}
  forgetBack()
  if (!saved || Date.now() - saved.at > BACK_TO_FOR) return
  diag('기억한 보드로', saved)
  router.replace(saved.path as never)
}

type Entry = { state: unknown; url: string }
const entryNow = (): Entry => ({ state: history.state, url: location.href })

// 화면들을 차례로 연다. 한꺼번에 열면 기록에 하나로 합쳐질 수 있어 넉넉히 띄운다. replaceFirst: 첫 화면은 지금 기록을 바꿔 연다.
// done: 다 연 뒤 각 화면의 기록(라우터 id와 주소)을 넘긴다.
const GAP = 150
function openInOrder(chain: string[], replaceFirst: boolean, done?: (entries: Entry[]) => void) {
  let i = 0
  let timer: ReturnType<typeof setTimeout>
  const entries: Entry[] = []
  const next = () => {
    if (i > 0) entries.push(entryNow())
    if (i === chain.length) return done?.(entries)
    if (i === 0 && replaceFirst) router.replace(chain[0] as never)
    else router.push(chain[i] as never)
    i++
    timer = setTimeout(next, GAP)
  }
  timer = setTimeout(next, 0)
  return () => clearTimeout(timer)
}

// 사용자가 맨 위 화면(카드)을 처음 만질 때, 그 손길 안에서 아래 화면들의 기록을 다시 쌓는다(건너뛰지 않는 기록).
function refillOnTouch(entries: Entry[]) {
  const top = entries.at(-1)
  if (!top || entries.length < 2) return () => {}
  const events = ['touchend', 'pointerup', 'keydown', 'click'] as const
  const stop = () => events.forEach((e) => window.removeEventListener(e, onTouch, true))
  function onTouch() {
    stop()
    const now = history.state as { id?: unknown } | null
    if (now?.id !== (top!.state as { id?: unknown } | null)?.id) return // 이미 다른 화면으로 갔다
    history.replaceState(entries[0].state, '', entries[0].url)
    for (const e of entries.slice(1)) history.pushState(e.state, '', e.url)
    forgetBack()
    diag('손길 안에서 기록 다시 쌓음', { historyLength: history.length })
  }
  events.forEach((e) => window.addEventListener(e, onTouch, true))
  return stop
}

// 맨 바깥 레이아웃에서 한 번 부른다. 라우터가 처음 화면을 그린 뒤에 첫 화면으로 바꾸고 차례로 연다.
export function useParentScreens() {
  useEffect(() => {
    const chain = pending
    pending = null
    diag('위 단계 쌓기', { chain })
    if (!chain) {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
      if (nav?.type === 'back_forward') setTimeout(backToRemembered, 0)
      const restored = (e: PageTransitionEvent) => { if (e.persisted) backToRemembered() }
      window.addEventListener('pageshow', restored)
      return () => window.removeEventListener('pageshow', restored)
    }
    const board = chain.at(-2)
    if (chain.length > 2 && board) rememberBack(board)
    let stopTouch = () => {}
    // 만지기 전에 뒤로가기로 이 문서의 첫 화면에 닿아도 기억한 보드로 바꾼다
    const onPop = () => setTimeout(backToRemembered, 0)
    window.addEventListener('popstate', onPop)
    const stopOpen = openInOrder(chain, true, (entries) => { stopTouch = refillOnTouch(entries) })
    return () => { stopOpen(); stopTouch(); window.removeEventListener('popstate', onPop) }
  }, [])
  // 앱이 떠 있을 때 알림을 누르면 서비스 워커가 알려 준다. 지금 화면 위에 그 세션 보드와 카드를 연다
  // (뒤로 가면 보드, 한 번 더 가면 보던 화면). 이미 그 보드를 보고 있으면 카드만 연다.
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
    if (!sw) return
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== 'miller-open' || typeof e.data.path !== 'string') return
      const path: string = e.data.path
      const [pathname, search = ''] = path.split('?')
      const board = parentsOf(base + pathname, '?' + search).at(-1)
      const here = location.pathname.slice(base.length) // 보드 주소에는 제목 같은 덧붙은 값이 있어 경로(세션)만 견준다
      const onBoard = board?.split('?')[0] === here
      const chain = board && board !== '/' && !onBoard && pathname.split('/').filter(Boolean).length === 2 ? [board, path] : [path]
      diag('알림 메시지 받음', { path, here, chain, historyLength: history.length })
      openInOrder(chain, false)
    }
    sw.addEventListener('message', onMessage)
    return () => sw.removeEventListener('message', onMessage)
  }, [])
}
