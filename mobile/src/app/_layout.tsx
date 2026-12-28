import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { applySafeArea } from '../safe-area'
import { useColors } from '../theme'
import { applyUpdate, useUpdate } from '../update'
import '../push' // 컴퓨터에 붙을 때마다 푸시 구독을 알린다

export default function Layout() {
  const color = useColors()
  useEffect(() => applySafeArea(color), [color])
  const update = useUpdate()
  return (
    <>
      <StatusBar style={color.bg === '#ffffff' ? 'dark' : 'light'} />
      <Stack
        screenOptions={{
          // 머리는 선 없이 제목을 가운데에(Orca 모바일 앱의 머리). 색은 상태 표시줄 띠(safe-area.web.ts)와 같은 bar.
          headerStyle: { backgroundColor: color.bar },
          headerShadowVisible: false,
          headerTitleAlign: 'center',
          headerTitleStyle: { fontSize: 16, fontWeight: '700' },
          headerTintColor: color.text,
          contentStyle: { backgroundColor: color.grouped },
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {update && (
        <View style={styles.updateWrap} pointerEvents="box-none">
          <Pressable style={[styles.update, { backgroundColor: color.accent }]} onPress={applyUpdate} accessibilityRole="button">
            <Text style={[styles.updateText, { color: color.onAccent }]}>새 버전이 있습니다 · 업데이트</Text>
          </Pressable>
        </View>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  updateWrap: { position: 'absolute', left: 0, right: 0, bottom: 16, alignItems: 'center' },
  update: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 20, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  updateText: { fontSize: 14, fontWeight: '600' },
})
