// 당겨서 새로고침(Orca 앱처럼 목록 맨 위에서 아래로 당겼다 놓으면 다시 읽는다).
// 웹(iOS 홈 화면 앱)은 기본 당겨서 새로고침이 없고 RefreshControl도 동작하지 않아 터치를 직접 읽는다.
// ScrollView 화면은 <PullRefresh>를, FlatList·SectionList는 usePullRefresh()를 쓴다.
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, RefreshControl, ScrollView, type ScrollViewProps, StyleSheet, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { useColors } from '../theme'

const READY = 48 // 이만큼(px, 무겁게 줄인 거리) 당기면 놓을 때 새로고침한다
const RING = 22
const CIRCUMFERENCE = 2 * Math.PI * 9

// attach: 목록의 ref에 단다. indicator: 목록 바로 위에 둔다. refreshControl: 목록에 넘긴다(앱에서만 쓰인다).
export function usePullRefresh(onRefresh: () => Promise<unknown>) {
  const color = useColors()
  const [refreshing, setRefreshing] = useState(false)
  const [pull, setPull] = useState(0)
  const [node, setNode] = useState<HTMLElement | null>(null) // 목록의 스크롤 영역(웹)
  const attach = useCallback((list: { getScrollableNode?: () => HTMLElement } | null) => setNode(list?.getScrollableNode?.() ?? null), [])
  const run = () => {
    setRefreshing(true)
    onRefresh().finally(() => setRefreshing(false))
  }
  const runRef = useRef(run)
  useEffect(() => { runRef.current = run })

  useEffect(() => {
    if (Platform.OS !== 'web' || !node) return
    let startY = 0
    let pulling = false
    let distance = 0
    const start = (e: TouchEvent) => {
      startY = e.touches[0].clientY
      pulling = node.scrollTop <= 0
      distance = 0
    }
    const move = (e: TouchEvent) => {
      if (!pulling) return
      const dy = e.touches[0].clientY - startY
      if (dy <= 0 || node.scrollTop > 0) { if (distance) { distance = 0; setPull(0) } return }
      e.preventDefault() // 페이지 전체가 고무줄처럼 끌려 내려가지 않게
      distance = Math.min(120, dy * 0.5) // 당길수록 무거워진다
      setPull(distance)
    }
    const end = () => {
      if (!pulling) return
      pulling = false
      if (distance >= READY) runRef.current()
      distance = 0
      setPull(0)
    }
    node.addEventListener('touchstart', start, { passive: true })
    node.addEventListener('touchmove', move, { passive: false })
    node.addEventListener('touchend', end)
    node.addEventListener('touchcancel', end)
    return () => {
      node.removeEventListener('touchstart', start)
      node.removeEventListener('touchmove', move)
      node.removeEventListener('touchend', end)
      node.removeEventListener('touchcancel', end)
    }
  }, [node])

  const shown = refreshing ? 48 : pull
  const progress = Math.min(1, pull / READY)
  const indicator = Platform.OS !== 'web' ? null : (
    <View pointerEvents="none" style={[styles.indicator, { height: shown, opacity: shown ? 1 : 0 }]}>
      {refreshing
        ? <ActivityIndicator color={color.accentText} />
        : (
            // 당긴 만큼 원이 채워진다. 다 차면 놓아서 새로고침(새로고침 중에는 같은 크기의 도는 원)
            <Svg width={RING} height={RING} viewBox="0 0 24 24" fill="none" style={{ transform: [{ rotate: `${Math.round(progress * 270) - 90}deg` }] }}>
              <Circle cx={12} cy={12} r={9} stroke={color.line} strokeWidth={2.5} />
              <Circle cx={12} cy={12} r={9} stroke={progress >= 1 ? color.accentText : color.muted} strokeWidth={2.5} strokeLinecap="round" strokeDasharray={`${CIRCUMFERENCE * progress} ${CIRCUMFERENCE}`} />
            </Svg>
          )}
    </View>
  )
  const refreshControl = Platform.OS === 'web' ? undefined : <RefreshControl refreshing={refreshing} onRefresh={run} />
  return { attach: attach as never, indicator, refreshControl }
}

export function PullRefresh({ onRefresh, children, style, ...rest }: Omit<ScrollViewProps, 'refreshControl'> & { onRefresh: () => Promise<unknown>; children: ReactNode }) {
  const { attach, indicator, refreshControl } = usePullRefresh(onRefresh)
  return (
    <View style={[{ flex: 1 }, style]}>
      {indicator}
      <ScrollView ref={attach} {...rest} style={{ flex: 1 }} refreshControl={refreshControl}>{children}</ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  indicator: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
})
