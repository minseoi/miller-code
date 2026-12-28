// 설정 › 알림
import { Stack } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { type PushState, usePush } from '../../push'
import { useHosts } from '../../remote'
import { useStyles } from '../../theme'
import { makeStyles } from '../../components/settings-style'

const PUSH_HINTS: Record<PushState, string> = {
  loading: '',
  unsupported: '이 브라우저는 푸시 알림을 받지 못합니다.',
  install: '아이폰은 홈 화면에 추가한 웹앱에서만 알림을 받습니다. 공유 › 홈 화면에 추가로 추가한 뒤 거기서 켜세요.',
  denied: '알림이 차단되어 있습니다. 기기 설정 › 알림에서 이 웹앱을 허용하세요.',
  off: '작업 카드가 완료되거나 결정이 필요해지면 알립니다. 컴퓨터가 켜져 있어야 옵니다.',
  on: '작업 카드가 완료되거나 결정이 필요해지면 알립니다. 컴퓨터가 켜져 있어야 옵니다.',
}

// 카드가 완료·결정 필요로 바뀌면 받는 푸시 알림. 웹앱에서만 된다(push.web.ts).
export default function Notifications() {
  const hosts = useHosts()
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { state, enable, disable } = usePush(hosts)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toggle = () => {
    if (busy) return
    setBusy(true)
    ;(state === 'on' ? disable() : enable()).then(() => setError(''), (err: Error) => setError(err.message)).finally(() => setBusy(false))
  }
  const can = state === 'on' || state === 'off'
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: '알림' }} />
      <View style={styles.group}>
        <Pressable style={[styles.row, !can && { opacity: 0.5 }]} disabled={!can || busy} onPress={toggle} accessibilityRole="switch" accessibilityState={{ checked: state === 'on' }}>
          <Text style={styles.text}>푸시 알림</Text>
          <Text style={[styles.small, { color: state === 'on' ? color.done : color.muted }]}>{busy ? '…' : state === 'on' ? '켜짐 · 끄기' : can ? '꺼짐 · 켜기' : '사용할 수 없음'}</Text>
        </Pressable>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Text style={styles.hint}>{PUSH_HINTS[state]}</Text>
    </ScrollView>
  )
}
