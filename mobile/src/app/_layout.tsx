import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { applySafeArea } from '../safe-area'
import { type Colors, font, useColors, useStyles } from '../theme'
import { applyUpdate, useUpdate } from '../update'
import { useParentScreens } from '../history'
import '../push' // 컴퓨터에 붙을 때마다 푸시 구독을 알린다

export default function Layout() {
  const color = useColors()
  useEffect(() => applySafeArea(color), [color])
  const update = useUpdate()
  useParentScreens() // 알림으로 깊은 화면에 바로 들어오면 위 단계 화면을 쌓는다(밀어서 뒤로가기)
  // 새 버전이 나오면 옛 화면은 아예 그리지 않고 업데이트 안내만 화면 가득 보인다.
  if (update) return <><StatusBar style={color.bg === '#ffffff' ? 'dark' : 'light'} /><UpdateScreen /></>
  return (
    <>
      <StatusBar style={color.bg === '#ffffff' ? 'dark' : 'light'} />
      <Stack
        screenOptions={{
          // 머리는 선 없이 제목을 가운데에(Orca 모바일 앱의 머리). 색은 상태 표시줄 띠(safe-area.web.ts)와 같은 bar.
          headerStyle: { backgroundColor: color.bar },
          headerShadowVisible: false,
          headerTitleAlign: 'center',
          headerTitleStyle: { fontSize: font.heading, fontWeight: '600' },
          headerTintColor: color.text,
          contentStyle: { backgroundColor: color.grouped },
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
    </>
  )
}

function UpdateScreen() {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const [busy, setBusy] = useState(false)
  return (
    <View style={styles.page}>
      <View style={styles.badge}>
        {/* 둥근 화살표(Heroicons arrow-path) */}
        <Svg width={44} height={44} viewBox="0 0 24 24">
          <Path d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" stroke={color.accentText} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </Svg>
      </View>
      <Text style={styles.title}>새 버전이 나왔습니다</Text>
      <Text style={styles.body}>업데이트하면 바로 새 버전으로 다시 열립니다.</Text>
      <Pressable style={[styles.button, busy && { opacity: 0.6 }]} disabled={busy} onPress={() => { setBusy(true); applyUpdate() }} accessibilityRole="button">
        {busy ? <ActivityIndicator color={color.onAccent} /> : <Text style={styles.buttonText}>업데이트</Text>}
      </Pressable>
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingBottom: 48, backgroundColor: color.grouped },
  badge: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: color.accentSoft },
  title: { marginTop: 24, fontSize: font.title, fontWeight: '600', color: color.text, textAlign: 'center' },
  body: { marginTop: 8, fontSize: 15, lineHeight: 22, color: color.muted, textAlign: 'center' },
  button: { marginTop: 28, alignSelf: 'stretch', maxWidth: 320, width: '100%', alignItems: 'center', justifyContent: 'center', height: 50, borderRadius: 12, backgroundColor: color.accent },
  buttonText: { fontSize: 16, fontWeight: '600', color: color.onAccent },
})
