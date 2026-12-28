// 키보드와 입력칸 자리 맞추기
import { useEffect, useState } from 'react'
import { Keyboard, type NativeSyntheticEvent, Platform } from 'react-native'

// 키보드가 화면 아래를 가리는 높이. 입력 창을 그 위로 올리는 데 쓴다.
// 웹(iOS Safari)은 키보드가 떠도 화면 크기가 그대로라 visualViewport로 보이는 영역을 잰다.
export function useKeyboardCover() {
  const [cover, setCover] = useState(0)
  useEffect(() => {
    if (Platform.OS === 'web') {
      const view = typeof window !== 'undefined' ? window.visualViewport : null
      if (!view) return
      const check = () => setCover(Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)))
      check()
      view.addEventListener('resize', check)
      view.addEventListener('scroll', check)
      return () => { view.removeEventListener('resize', check); view.removeEventListener('scroll', check) }
    }
    const show = Keyboard.addListener('keyboardDidShow', (e) => setCover(e.endCoordinates.height))
    const hide = Keyboard.addListener('keyboardDidHide', () => setCover(0))
    return () => { show.remove(); hide.remove() }
  }, [])
  return cover
}

// 화면 아래쪽 입력칸을 누르면, 키보드가 다 올라온 뒤 그 칸을 키보드 위 보이는 영역의 가운데로 스크롤한다.
// 웹(iOS Safari)만: 키보드가 떠도 화면 크기는 그대로라 visualViewport로 보이는 영역을 잰다.
// 스크롤 영역 아래에 키보드만큼 여백(useKeyboardCover)을 둬야 맨 아래 칸도 가운데까지 올라온다.
export function centerOnFocus(event: NativeSyntheticEvent<unknown>) {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.visualViewport) return
  const input = event.target as unknown as HTMLElement
  const view = window.visualViewport
  let tries = 0
  let last = -1
  const step = () => {
    // 키보드가 올라오는 동안 보이는 높이가 바뀐다. 두 번 연속 같으면 다 올라온 것이다.
    if (view.height !== last && tries++ < 12) { last = view.height; return setTimeout(step, 80) }
    let scroller = input.parentElement
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement
    if (!scroller) return
    const rect = input.getBoundingClientRect()
    const delta = rect.top + rect.height / 2 - (view.offsetTop + view.height / 2)
    scroller.scrollBy({ top: delta, behavior: 'smooth' })
  }
  setTimeout(step, 80)
}
