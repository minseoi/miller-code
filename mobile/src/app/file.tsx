// 파일 내용 보기. 긴 줄은 옆으로 스크롤한다.
import { Stack, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { Platform, ScrollView, StyleSheet, Text } from 'react-native'
import { call } from '../remote'
import { type Colors, useStyles } from '../theme'

export default function File() {
  const styles = useStyles(makeStyles)
  const { space, path } = useLocalSearchParams<{ space: string; path: string }>()
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    call<string>('file', space, path).then(setText, (err: Error) => setError(err.message))
  }, [space, path])

  return (
    <>
      <Stack.Screen options={{ title: path.slice(path.lastIndexOf('/') + 1) }} />
      {error || text === null
        ? <Text style={styles.notice}>{error || '읽는 중…'}</Text>
        : (
            <ScrollView contentContainerStyle={styles.page}>
              <ScrollView horizontal>
                <Text style={styles.code} selectable>{text}</Text>
              </ScrollView>
            </ScrollView>
          )}
    </>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 12, paddingBottom: 48 },
  notice: { padding: 16, color: color.muted, textAlign: 'center' },
  code: { fontSize: 13, lineHeight: 19, color: color.text, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
})
