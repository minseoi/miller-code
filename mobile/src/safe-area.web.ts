// 웹앱은 Expo Router가 안전 영역 값을 0으로 고정해서, 아이폰 노치·홈 바에 화면이 가려진다.
// 화면 전체(#root)를 위·옆 안전 영역만큼 안쪽으로 밀고, 밀린 띠는 테마 색으로 칠한다.
// 아래(홈 바)는 비우지 않는다: 화면이 맨 아래까지 내려가 자기 색으로 채우고, 탭 막대와 스크롤 끝이 BOTTOM_INSET만큼 띄운다.
// 위쪽 띠는 상단바와 같은 색이다. 라이트 테마의 상태 표시줄 글자색은 scripts/pwa.js가 정한다.
// iOS(Safari·Chrome 모두 WebKit)는 맨 위에 고정된 불투명 요소가 없으면 상태 표시줄 밑을 흐리게 처리한다.
// 그래서 상단바 색의 고정 막대(#miller-top-edge)를 맨 위에 깐다. 반투명·blur가 있으면 안 되고,
// iOS가 색을 한 번 읽고 기억하므로 테마가 바뀌면 막대를 새로 갈아 끼운다.
// 가로로 돌렸다 세로로 돌아오면 iOS가 문서를 스크롤된 채로 두거나 env() 값을 늦게 고쳐서,
// 상단바가 고정 막대 밑으로 밀려 안 보였다. 그래서 #root를 화면에 고정하고(문서가 스크롤돼도 따라가지 않게),
// 화면 크기가 바뀔 때마다 스크롤을 맨 위로 되돌리고 안전 영역 스타일을 다시 붙여 env()를 새로 읽게 한다.
// 웹이라 버튼·제목을 길게 누르면 글자가 선택되고 복사 메뉴가 떴다. 앱처럼 전체 선택을 막고,
// 입력칸과 selectable을 준 Text(카드 본문, 파일, 기록 — react-native-web이 user-select:text를 붙인다)만 선택되게 둔다.
import type { Colors } from './theme'

const STYLE = `#root{position:fixed;top:0;right:0;bottom:0;left:0;height:auto;box-sizing:border-box;padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);background:var(--miller-edge)}
html,body{background:var(--miller-edge);overflow:hidden;overscroll-behavior:none}
body{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
input,textarea,[contenteditable]{-webkit-user-select:text;user-select:text;-webkit-touch-callout:default}
`

function refresh() {
  window.scrollTo(0, 0)
  const style = document.getElementById('miller-safe-area')
  // 내용을 조금 바꿔 다시 붙이면 브라우저가 env()를 새로 계산한다.
  if (style) style.textContent = style.textContent === STYLE ? `${STYLE} ` : STYLE
}

export function applySafeArea(color: Colors) {
  if (typeof document === 'undefined') return
  if (!document.getElementById('miller-safe-area')) {
    const style = document.createElement('style')
    style.id = 'miller-safe-area'
    style.textContent = STYLE
    document.head.appendChild(style)
    // 돌린 직후에는 크기가 아직 덜 바뀌어 있어 조금 뒤에 한 번 더 한다.
    const settle = () => { refresh(); setTimeout(refresh, 300) }
    window.addEventListener('orientationchange', settle)
    window.addEventListener('resize', settle)
    window.visualViewport?.addEventListener('resize', () => { if (window.scrollY) window.scrollTo(0, 0) })
  }
  document.documentElement.style.setProperty('--miller-edge', color.bar)
  const old = document.getElementById('miller-top-edge')
  if (old?.dataset.color !== color.bar) {
    const edge = document.createElement('div')
    edge.id = 'miller-top-edge'
    edge.dataset.color = color.bar
    edge.setAttribute('aria-hidden', 'true')
    edge.style.cssText = `position:fixed;top:0;left:0;right:0;height:max(env(safe-area-inset-top),12px);background:${color.bar};z-index:2147483647;pointer-events:none`
    if (old) old.replaceWith(edge)
    else document.body.appendChild(edge)
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color.bar)
}

// 홈 바 높이(없으면 min). 탭 막대 아래 여백이나 스크롤 끝 여백에 쓴다.
export const bottomInset = (min: number) => `max(env(safe-area-inset-bottom), ${min}px)` as unknown as number
