// 웹앱은 Expo Router가 안전 영역 값을 0으로 고정해서, 아이폰 노치·홈 바에 화면이 가려진다.
// 화면 전체(#root)를 안전 영역만큼 안쪽으로 밀고, 밀린 띠는 테마 색으로 칠한다.
// 홈 화면 앱은 상태 표시줄 글자가 늘 흰색(black-translucent)이라 위쪽 띠는 늘 어두운 색으로 둔다.
import type { Colors } from './theme'

const STYLE = `#root{box-sizing:border-box;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);background:var(--miller-edge)}
html,body{background:var(--miller-edge)}
#root::before{content:'';position:fixed;left:0;right:0;top:0;height:env(safe-area-inset-top);background:var(--miller-top);z-index:2147483647;pointer-events:none}`

export function applySafeArea(color: Colors) {
  if (typeof document === 'undefined') return
  if (!document.getElementById('miller-safe-area')) {
    const style = document.createElement('style')
    style.id = 'miller-safe-area'
    style.textContent = STYLE
    document.head.appendChild(style)
  }
  const isDark = color.bg !== '#ffffff'
  const top = isDark ? color.bar : '#1f2328'
  document.documentElement.style.setProperty('--miller-edge', color.bar)
  document.documentElement.style.setProperty('--miller-top', top)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', top)
}
