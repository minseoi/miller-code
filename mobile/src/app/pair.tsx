// 연결 링크(https://릴레이/pair#miller1-...)로 열면 이 기기를 그 컴퓨터에 등록한다.
// 연결 코드는 # 뒤에 있어 릴레이 서버로 보내지지 않는다.
import { Stack, router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { hostLabel, pairHost } from '../remote'
import { type Colors, useStyles } from '../theme'

export default function Pair() {
  const styles = useStyles(makeStyles)
  const [code] = useState(() => (typeof location === 'undefined' ? '' : decodeURIComponent(location.hash.slice(1))))
  const [state, setState] = useState<{ done?: string; error?: string }>(code ? {} : { error: '연결 코드가 없습니다. 링크를 다시 복사해 주세요.' })
  useEffect(() => {
    if (!code) return
    // 주소창과 방문 기록에 코드를 남기지 않는다(라우터가 처음 그릴 때 주소를 다시 쓰므로 그 뒤에 지운다).
    const forget = () => history.replaceState(history.state, '', location.pathname)
    setTimeout(forget, 0)
    pairHost(code).then((host) => setState({ done: hostLabel(host) }), (err: Error) => setState({ error: err.message })).finally(forget)
  }, [code])
  return (
    <View style={styles.page}>
      <Stack.Screen options={{ title: '컴퓨터 연결' }} />
      <Text style={styles.text}>{state.done ? `${state.done}에 연결했습니다.` : state.error ?? '연결하는 중…'}</Text>
      {!!(state.done || state.error) && (
        <Pressable style={styles.button} onPress={() => router.replace('/')}><Text style={styles.buttonText}>작업 공간으로</Text></Pressable>
      )}
      {!!state.done && <Text style={styles.hint}>홈 화면에 추가하면 앱처럼 쓸 수 있습니다.</Text>}
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  text: { fontSize: 16, color: color.text, textAlign: 'center' },
  hint: { fontSize: 13, color: color.muted, textAlign: 'center' },
  button: { paddingHorizontal: 18, paddingVertical: 11, borderRadius: 8, backgroundColor: color.accent },
  buttonText: { fontSize: 15, fontWeight: '600', color: color.onAccent },
})
