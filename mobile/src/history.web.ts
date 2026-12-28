// 알림을 눌러 카드 화면이 바로 열리면 기록에 그 화면 하나뿐이라, 아이폰에서 왼쪽 끝을 밀어 뒤로 가는
// 동작(브라우저 기록 뒤로)이 아무 데도 가지 않는다. 그래서 처음 연 화면이 깊은 화면이면 그 아래에 첫 화면
// (작업 공간 목록) 하나만 깔아 둔다: 뒤로 가면 첫 화면, 거기서 더는 가지 않는다.
// 위 단계를 여러 겹 쌓아 보기도 했지만, 아이폰은 사용자가 손대지 않고 쌓은 기록을 뒤로가기에서 건너뛰고
// 손길에 맞춰 다시 쌓으면 첫 화면 아래에도 기록이 남아 첫 화면에서까지 뒤로가 되어 걷어 냈다.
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

const fresh = () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type !== 'back_forward'
const here = () => (location.pathname.startsWith(base) ? location.pathname.slice(base.length) : location.pathname) || '/'
const pending: { path: string } | null = typeof window !== 'undefined' && fresh() && parentsOf(location.pathname, location.search).length
  ? { path: here() + location.search }
  : null
let started = false

// 맨 바깥 레이아웃에서 한 번 부른다.
export function useParentScreens() {
  // 깊은 화면으로 열렸으면: 지금 기록을 첫 화면으로 바꾸고 그 위에 그 화면을 연다(한꺼번에 하면 기록이 합쳐질 수 있어 띄운다).
  useEffect(() => {
    if (started) return
    started = true
    diag('위 단계 쌓기', { path: pending?.path ?? null })
    if (!pending) return
    const { path } = pending
    router.replace('/' as never)
    const timer = setTimeout(() => router.push(path as never), 150)
    return () => clearTimeout(timer)
  }, [])
  // 앱이 떠 있을 때 알림을 누르면 서비스 워커가 알려 준다(아이폰은 늘 새로 열어 이 길로 오지 않는다).
  // 보던 화면 위에 카드만 연다. 뒤로 가면 보던 화면이다.
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined
    if (!sw) return
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== 'miller-open' || typeof e.data.path !== 'string') return
      diag('알림 메시지 받음', { path: e.data.path, here: here(), historyLength: history.length })
      router.push(e.data.path as never)
    }
    sw.addEventListener('message', onMessage)
    return () => sw.removeEventListener('message', onMessage)
  }, [])
}
