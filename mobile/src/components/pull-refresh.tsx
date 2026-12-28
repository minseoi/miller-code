// 당겨서 새로고침(Orca 앱처럼 목록 맨 위에서 아래로 당겼다 놓으면 다시 읽는다).
// 웹(iOS 홈 화면 앱)은 기본 당겨서 새로고침이 없고 RefreshControl도 동작하지 않아 터치를 직접 읽는다.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, RefreshControl, ScrollView, type ScrollViewProps, StyleSheet, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useColors } from '../theme'

const THRESHOLD = 64 // 이만큼(px) 당기면 놓을 때 새로고침한다
type Props = Omit<ScrollViewProps, 'refreshControl'> & { onRefresh: () => Promise<unknown>; children: ReactNode }

export function PullRefresh({ onRefresh, children, style, ...rest }: Props) {
  const color = useColors()
  const [refreshing, setRefreshing] = useState(false)
  const [pull, setPull] = useState(0)
  const scroll = useRef<{ getScrollableNode?: () => HTMLElement } | null>(null)
  const refreshRef = useRef(onRefresh)
  useEffect(() => { refreshRef.current = onRefresh })
  const run = () => {
    setRefreshing(true)
    refreshRef.current().finally(() => setRefreshing(false))
  }
  const runRef = useRef(run)
  useEffect(() => { runRef.current = run })

  useEffect(() => {
    if (Platform.OS !== 'web') return
    const node = scroll.current?.getScrollableNode?.()
    if (!node) return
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
      if (distance >= THRESHOLD * 0.75) runRef.current()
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
  }, [])

  if (Platform.OS !== 'web') {
    return <ScrollView {...rest} style={style} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={run} />}>{children}</ScrollView>
  }
  const shown = refreshing ? 48 : pull
  const ready = pull >= THRESHOLD * 0.75
  return (
    <View style={[{ flex: 1 }, style]}>
      <View pointerEvents="none" style={[styles.indicator, { height: shown, opacity: shown ? 1 : 0 }]}>
        {refreshing
          ? <ActivityIndicator color={color.muted} />
          : (
              <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" style={{ transform: [{ rotate: `${ready ? 180 : Math.round((pull / (THRESHOLD * 0.75)) * 180)}deg` }] }}>
                <Path d="M12 4.5v15m0 0 6.75-6.75M12 19.5l-6.75-6.75" stroke={color.muted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            )}
      </View>
      <ScrollView ref={scroll as never} {...rest} style={{ flex: 1 }}>{children}</ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  indicator: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
})
