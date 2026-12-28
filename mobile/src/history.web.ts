// 알림을 눌러 카드 화면이 바로 열리면 브라우저 기록에 그 화면 하나뿐이라, 아이폰에서 왼쪽 끝을 밀어 뒤로 가는
// 동작(브라우저 기록 뒤로)이 아무 데도 가지 않는다. 처음 연 화면이 깊은 화면이면 그 앞에 위 단계 화면들
// (첫 화면 → 작업 공간 → 보드)을 기록에 깔아, 밀 때마다 한 단계씩 올라가게 한다.
// 라우터가 주소를 읽기 전에(이 파일을 불러올 때) 한 번만 한다. 새로고침한 화면은 기록에 상태가 남아 있어 건너뛴다.
const base = (process.env.EXPO_BASE_URL ?? '').replace(/\/+$/, '')

export function parentsOf(pathname: string, search: string): string[] {
  const rest = pathname.startsWith(base) ? pathname.slice(base.length) : pathname
  const parts = rest.split('/').filter(Boolean).map(decodeURIComponent)
  const q = new URLSearchParams(search)
  const host = q.get('host') ?? ''
  const space = q.get('space') ?? ''
  const at = (path: string, params?: Record<string, string>) => base + path + (params ? '?' + new URLSearchParams(params) : '')
  const spaceUrl = (extra: Record<string, string> = {}) => at('/space', { host, path: space, name: space.slice(space.replace(/\/+$/, '').lastIndexOf('/') + 1), ...extra })
  if (!parts.length) return []
  if (parts[0] === 'space') return [at('/')]
  if (parts[0] === 'settings') return parts.length > 1 ? [at('/'), at('/settings')] : [at('/')]
  if (parts[0] === 'file') return host && space ? [at('/'), spaceUrl({ view: 'files' })] : [at('/')]
  if (!host || !space) return [at('/')]
  if (parts.length === 1) return [at('/'), spaceUrl()]
  return [at('/'), spaceUrl(), at('/' + encodeURIComponent(parts[0]), { host, space })]
}

if (typeof window !== 'undefined' && window.history.state == null) {
  const here = location.pathname + location.search + location.hash
  const parents = parentsOf(location.pathname, location.search)
  if (parents.length) {
    window.history.replaceState(null, '', parents[0])
    for (const url of parents.slice(1)) window.history.pushState(null, '', url)
    window.history.pushState(null, '', here)
  }
}
