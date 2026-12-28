// 알림을 눌러 카드 화면이 바로 열리면 기록에 그 화면 하나뿐이라, 아이폰에서 왼쪽 끝을 밀어 뒤로 가는
// 동작(브라우저 기록 뒤로)이 아무 데도 가지 않는다. 처음 연 화면이 깊은 화면이면 첫 화면부터 위 단계 화면들
// (첫 화면 → 작업 공간 → 보드)을 라우터로 차례로 열어 쌓는다. 그러면 밀 때마다 평소처럼 한 단계씩 올라간다.
// 기록을 직접 꾸미면(pushState) 라우터가 모르는 기록이 생겨, 밀어서 돌아갈 때 빈 화면이 된다. 꼭 라우터로 연다.
import { router } from 'expo-router'
import { useEffect } from 'react'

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

// 이 문서를 새로 열었을 때만(새로고침·앞뒤 이동은 아니다). 알림으로 열면 새로 연 것이다.
const fresh = () => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'navigate'
let pending: string[] | null = typeof window !== 'undefined' && fresh()
  ? (() => {
      const parents = parentsOf(location.pathname, location.search)
      const rest = location.pathname.startsWith(base) ? location.pathname.slice(base.length) : location.pathname
      return parents.length ? [...parents, (rest || '/') + location.search] : null
    })()
  : null

// 맨 바깥 레이아웃에서 한 번 부른다. 라우터가 처음 화면을 그린 뒤에 첫 화면으로 바꾸고 차례로 연다.
// 한꺼번에 열면 기록에 하나로 합쳐질 수 있어 조금씩 띄운다.
export function useParentScreens() {
  useEffect(() => {
    const chain = pending
    pending = null
    if (!chain) return
    let i = 0
    let timer: ReturnType<typeof setTimeout>
    const next = () => {
      if (i === 0) router.replace(chain[0] as never)
      else router.push(chain[i] as never)
      if (++i < chain.length) timer = setTimeout(next, 60)
    }
    timer = setTimeout(next, 0)
    return () => clearTimeout(timer)
  }, [])
}
