// 파일 내용 보기와 고치기. 저장할 때 그 사이 호스트에서 파일이 바뀌었으면 덮어쓸지 묻는다.
import { Stack, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { call } from '../remote'
import { type Colors, useStyles } from '../theme'
import { bottomInset } from '../safe-area'
import { spaceName, useUpOptions } from '../components/up'

type Read = { value?: string; file?: string; error?: string }
type Saved = { conflict?: boolean; error?: string }

export default function File() {
  const styles = useStyles(makeStyles)
  const { host, space, path } = useLocalSearchParams<{ host: string; space: string; path: string }>()
  const up = useUpOptions({ pathname: '/space', params: { host, path: space, name: spaceName(space), view: 'files' } })
  const [file, setFile] = useState('')
  const [base, setBase] = useState<string | null>(null) // 마지막으로 읽거나 저장한 내용
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [state, setState] = useState<'' | 'saving' | 'conflict'>('')
  const [error, setError] = useState('')

  useEffect(() => {
    call<Read>(host, 'files:read', space, path).then((read) => {
      if (read.error) return setError(read.error)
      setFile(read.file!)
      setBase(read.value!)
      setText(read.value!)
    }, (err: Error) => setError(err.message))
  }, [host, space, path])

  const save = async (force = false) => {
    setState('saving')
    setError('')
    try {
      const saved = await call<Saved>(host, 'document:save', space, { file, content: text, base, force })
      if (saved.conflict) return setState('conflict')
      if (saved.error) throw new Error(saved.error)
      setBase(text)
      setEditing(false)
      setState('')
    } catch (err) {
      setError((err as Error).message)
      setState('')
    }
  }
  const changed = base !== null && text !== base

  return (
    <>
      <Stack.Screen
        options={{
          title: path.slice(path.lastIndexOf('/') + 1),
          ...up,
          headerRight: () => base === null ? null : editing
            ? <Pressable hitSlop={10} disabled={state === 'saving'} onPress={() => (changed ? save() : setEditing(false))}><Text style={styles.headerButton}>{state === 'saving' ? '저장 중…' : changed ? '저장' : '완료'}</Text></Pressable>
            : <Pressable hitSlop={10} onPress={() => setEditing(true)}><Text style={styles.headerButton}>편집</Text></Pressable>,
        }}
      />
      {state === 'conflict' && (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>그 사이 파일이 바뀌었습니다.</Text>
          <Pressable onPress={() => save(true)}><Text style={styles.link}>덮어쓰기</Text></Pressable>
          <Pressable onPress={() => setState('')}><Text style={styles.link}>취소</Text></Pressable>
        </View>
      )}
      {!!error && <Text style={styles.notice}>{error}</Text>}
      {base === null
        ? !error && <Text style={styles.notice}>읽는 중…</Text>
        : editing
          ? <TextInput style={[styles.code, styles.editor]} value={text} onChangeText={setText} multiline autoCapitalize="none" autoCorrect={false} spellCheck={false} textAlignVertical="top" autoFocus />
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
  page: { padding: 12, paddingBottom: bottomInset(48) },
  headerButton: { paddingHorizontal: 12, fontSize: 15, color: color.accentText },
  notice: { padding: 16, color: color.muted, textAlign: 'center' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12, backgroundColor: color.bar },
  bannerText: { flex: 1, color: color.text },
  link: { color: color.accentText, fontWeight: '600' },
  code: { fontSize: 13, lineHeight: 19, color: color.text, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
  editor: { flex: 1, padding: 12, backgroundColor: color.bg },
})
