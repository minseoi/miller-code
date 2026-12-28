// 설정 › 진단 기록: 앱과 서비스 워커가 남긴 일(시작, 알림 누름, 뒤로가기 등)을 보고 복사한다. 문제를 알려 줄 때 붙여 넣는다.
import { Stack } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { clearDiag, type DiagEntry, readDiag } from '../../diag'
import { bottomInset } from '../../safe-area'
import { type Colors, useStyles } from '../../theme'

const line = (e: DiagEntry) => `${new Date(e.t).toLocaleTimeString('ko-KR', { hour12: false })} [${e.src}] ${e.msg}${e.data === undefined ? '' : ' ' + JSON.stringify(e.data)}`

export default function Diagnostics() {
  const styles = useStyles(makeStyles)
  const [entries, setEntries] = useState<DiagEntry[] | null>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => { readDiag().then(setEntries) }, [])
  const text = (entries ?? []).map(line).join('\n')
  const copy = () => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {})
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: '진단 기록' }} />
      <View style={styles.actions}>
        <Pressable style={styles.button} onPress={copy}><Text style={styles.buttonText}>{copied ? '복사했습니다' : '전체 복사'}</Text></Pressable>
        <Pressable style={styles.button} onPress={() => clearDiag().then(() => setEntries([]))}><Text style={styles.buttonText}>지우기</Text></Pressable>
      </View>
      <Text selectable style={styles.log}>{entries === null ? '읽는 중…' : text || '기록이 없습니다'}</Text>
    </ScrollView>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 16, paddingBottom: bottomInset(32), gap: 12 },
  actions: { flexDirection: 'row', gap: 8 },
  button: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, backgroundColor: color.bar },
  buttonText: { fontSize: 14, color: color.text },
  log: { fontFamily: 'Menlo, monospace', fontSize: 11, lineHeight: 16, color: color.text, userSelect: 'text' } as object,
})
