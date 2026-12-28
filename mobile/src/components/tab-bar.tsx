// 화면 아래 탭 막대(Orca 모바일 앱의 하단바를 따랐다). 고른 탭은 채운 아이콘에 본문 글자색,
// 나머지는 선 아이콘에 흐린 색이다. 강조색은 쓰지 않는다. 키보드가 올라오면 자리를 비켜 준다(터미널 입력칸이 가려지지 않게).
import { useEffect, useState } from 'react'
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { bottomInset } from '../safe-area'
import { useCovered } from './loading'
import { type Colors, useStyles } from '../theme'
import type { TabIcon } from './tab-icons'

export type Tab<T extends string> = { value: T; label: string; icon: TabIcon }

export function TabBar<T extends string>({ tabs, value, onChange }: { tabs: readonly Tab<T>[]; value: T; onChange: (value: T) => void }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardUp()
  const covered = useCovered()
  if (keyboard || covered) return null
  return (
    // 막대가 홈 바 자리까지 내려가 같은 색으로 채운다. 홈 바가 없어도 아래에 조금 여유를 둔다.
    <View style={[styles.bar, { paddingBottom: Platform.OS === 'web' ? bottomInset(8) : Math.max(insets.bottom, 8) }]} accessibilityRole="tablist">
      {tabs.map(({ value: v, label, icon: Icon }) => {
        const on = v === value
        const tint = on ? color.text : color.muted
        return (
          <Pressable
            key={v}
            style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
            onPress={() => { if (!on) onChange(v) }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
          >
            <View style={styles.icon}><Icon size={24} color={tint} active={on} /></View>
            <Text style={[styles.label, { color: tint }]} numberOfLines={1}>{label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

// 키보드가 화면을 150px 넘게 가리면 올라온 것으로 본다. 웹은 visualViewport로 잰다.
function useKeyboardUp() {
  const [up, setUp] = useState(false)
  useEffect(() => {
    if (Platform.OS === 'web') {
      const view = typeof window !== 'undefined' ? window.visualViewport : null
      if (!view) return
      const check = () => setUp(window.innerHeight - view.height > 150)
      view.addEventListener('resize', check)
      return () => view.removeEventListener('resize', check)
    }
    const show = Keyboard.addListener('keyboardDidShow', () => setUp(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setUp(false))
    return () => { show.remove(); hide.remove() }
  }, [])
  return up
}

const makeStyles = (color: Colors) => StyleSheet.create({
  // 크기는 Orca 모바일 TabBar와 같다: 위 8, 아이콘 24, 아이콘–글자 2, 아래 max(홈 바, 8). 그 밖의 여백은 두지 않는다.
  bar: { flexDirection: 'row', paddingHorizontal: 4, borderTopWidth: Platform.OS === 'web' ? 0.5 : StyleSheet.hairlineWidth, borderTopColor: color.line, backgroundColor: color.bar },
  tab: { flex: 1, alignItems: 'center', gap: 2, paddingTop: 8 },
  pressed: { opacity: 0.5 },
  icon: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 11, lineHeight: 13, fontWeight: '500' },
})
