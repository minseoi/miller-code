// 진단 기록: 아이폰에서만 생기는 문제(알림으로 연 화면에서 밀어서 뒤로가기 등)를 여기서 볼 수 없어서,
// 앱과 서비스 워커가 일어난 일을 기기에 남기고 설정 › 진단 기록에서 보고 복사할 수 있게 한다. 밖으로 보내지 않는다.
export type DiagEntry = { t: number; src: string; msg: string; data?: unknown }
const KEY = 'miller-diag'
const LIMIT = 150

const load = (): DiagEntry[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } }
export function diag(msg: string, data?: unknown) {
  try { localStorage.setItem(KEY, JSON.stringify([...load(), { t: Date.now(), src: 'app', msg, data }].slice(-LIMIT))) } catch {}
}

// 서비스 워커는 localStorage를 못 써서 캐시('diag-miller', 새 버전이 지우는 miller- 캐시와 다른 이름)에 남긴다.
export async function readDiag(): Promise<DiagEntry[]> {
  let fromWorker: DiagEntry[] = []
  try { fromWorker = await (await (await caches.open('diag-miller')).match('/diag'))?.json() ?? [] } catch {}
  return [...load(), ...fromWorker].sort((a, b) => a.t - b.t)
}
export async function clearDiag() {
  localStorage.removeItem(KEY)
  try { await caches.delete('diag-miller') } catch {}
}

if (typeof window !== 'undefined') {
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  diag('시작', {
    url: location.pathname + location.search,
    type: nav?.type,
    historyLength: history.length,
    state: history.state,
    referrer: document.referrer,
    standalone: matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true,
  })
  window.addEventListener('popstate', (e) => diag('popstate', { url: location.pathname + location.search, state: e.state, historyLength: history.length }))
  window.addEventListener('pageshow', (e) => diag('pageshow', { url: location.pathname, persisted: e.persisted }))
  window.addEventListener('pagehide', (e) => diag('pagehide', { url: location.pathname, persisted: e.persisted }))
  document.addEventListener('visibilitychange', () => diag('visibility', { state: document.visibilityState, url: location.pathname }))
}
