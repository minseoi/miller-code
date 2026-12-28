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
// - 앱이 백그라운드에 있어도 서비스 워커에게는 창이 없다고 나와 늘 새로 연다. 이때 첫 화면('/') 문서가 먼저 하나 생기고
//   그다음 카드 주소 문서가 열리기도 한다.
// - 손대지 않고 코드로 쌓은 기록(router.push)은 밀어서 뒤로가기에서 건너뛴다.
// 그래서 위 단계를 여럿 쌓지 않고, 처음 기록을 그 세션 보드로 바꾼 뒤 카드 하나만 연다(뒤로 가면 보드).
// 쌓은 카드가 건너뛰어져 먼저 생긴 첫 화면 문서로 돌아오면, 거기서 방금 연 보드로 바꿔 보인다(아래 BOARD_KEY).
const fresh = () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type !== 'back_forward'
const here = () => (location.pathname.startsWith(base) ? location.pathname.slice(base.length) : location.pathname) || '/'
let pending: string[] | null = typeof window !== 'undefined' && fresh()
  ? (() => {
      const parents = parentsOf(location.pathname, location.search)
      if (!parents.length) return null
      // 카드면 [보드, 카드], 그 밖의 깊은 화면은 [바로 위 화면, 그 화면]
      return [parents.at(-1)!, here() + location.search]
    })()
  : null

// 알림으로 카드를 열며 기억해 두는 보드. 뒤로 가서 첫 화면 문서가 다시 열리면 이 보드로 바꾼다.
const BOARD_KEY = 'miller-back-to'
const BACK_TO_FOR = 10 * 60_000
function rememberBack(path: string) {
  try { localStorage.setItem(BOARD_KEY, JSON.stringify({ path, at: Date.now() })) } catch {}
}
// 첫 화면 문서가 뒤로가기로 다시 열렸을 때(새로 그려졌든 저장해 둔 화면이 되살아났든) 기억한 보드로 바꾼다.
function backToRemembered() {
  if (here() !== '/') return
  let saved: { path: string; at: number } | null = null
  try { saved = JSON.parse(localStorage.getItem(BOARD_KEY) ?? 'null') } catch {}
  localStorage.removeItem(BOARD_KEY)
  if (!saved || Date.now() - saved.at > BACK_TO_FOR) return
  diag('기억한 보드로', saved)
  router.replace(saved.path as never)
}

// 화면들을 차례로 연다. 한꺼번에 열면 기록에 하나로 합쳐질 수 있어 넉넉히 띄운다. replaceFirst: 첫 화면은 지금 기록을 바꿔 연다.
const GAP = 150
function openInOrder(chain: string[], replaceFirst: boolean) {
  let i = 0
  let timer: ReturnType<typeof setTimeout>
  const next = () => {
    if (i === 0 && replaceFirst) router.replace(chain[0] as never)
    else router.push(chain[i] as never)
    if (++i < chain.length) timer = setTimeout(next, GAP)
  }
  timer = setTimeout(next, 0)
  return () => clearTimeout(timer)
}

// 맨 바깥 레이아웃에서 한 번 부른다. 라우터가 처음 화면을 그린 뒤에 첫 화면으로 바꾸고 차례로 연다.
// 한꺼번에 열면 기록에 하나로 합쳐질 수 있어 조금씩 띄운다.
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
    if (chain[0] !== '/') rememberBack(chain[0])
    return openInOrder(chain, true)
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
