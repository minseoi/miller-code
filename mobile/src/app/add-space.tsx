// 컴퓨터의 폴더를 골라 작업 공간으로 더한다. 홈 폴더에서 시작해 폴더를 눌러 들어가고, 맨 위의 '이 폴더 추가'로 더한다.
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Loading } from '../components/loading'
import { FolderIcon, ListRow, ListSection, Tile } from '../components/list'
import { call, useRemote } from '../remote'
import { bottomInset } from '../safe-area'
import { type Colors, useColors, useStyles } from '../theme'

type Folders = { path: string; parent: string | null; dirs: string[]; shared: boolean }

export default function AddSpace() {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const { host } = useLocalSearchParams<{ host: string }>()
  const [dir, setDir] = useState('')
  const { data, error } = useRemote<Folders>(host, 'folders', dir)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const open = (next: string) => { setFailed(''); setDir(next) }
  const add = async () => {
    if (!data || busy) return
    setBusy(true)
    try {
      await call(host, 'spaces:add', data.path)
      router.back()
    } catch (err) {
      setFailed((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Stack.Screen options={{ title: '작업 공간 추가' }} />
      {!data ? <Loading host={host} label="폴더 여는 중" error={error} /> : (
        <ScrollView contentContainerStyle={styles.list}>
          <View style={styles.top}>
            <Text style={styles.path} selectable>{data.path}</Text>
            <Pressable style={[styles.button, (busy || data.shared) && { opacity: 0.5 }]} disabled={busy || data.shared} onPress={add}>
              <Text style={styles.buttonText}>{data.shared ? '이미 추가한 폴더입니다' : '이 폴더 추가'}</Text>
            </Pressable>
            {!!failed && <Text style={styles.error}>{failed}</Text>}
          </View>
          <ListSection>
            {data.parent && <ListRow title="상위 폴더" subtitle={data.parent} subtitleLines={1} left={<Tile><FolderIcon color={color.muted} /></Tile>} onPress={() => open(data.parent!)} />}
            {data.dirs.map((name) => (
              <ListRow key={name} title={name} titleLines={1} left={<Tile><FolderIcon color={color.text} /></Tile>} onPress={() => open(`${data.path.replace(/\/$/, '')}/${name}`)} />
            ))}
            {!data.dirs.length && <ListRow title="하위 폴더가 없습니다" dim chevron={false} />}
          </ListSection>
        </ScrollView>
      )}
    </>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { paddingTop: 12, paddingBottom: bottomInset(32) },
  top: { gap: 10, paddingBottom: 4 },
  path: { marginHorizontal: 16, fontSize: 13, color: color.muted },
  button: { marginHorizontal: 16, alignItems: 'center', padding: 12, borderRadius: 10, backgroundColor: color.accent },
  buttonText: { fontSize: 15, fontWeight: '600', color: color.onAccent },
  error: { marginHorizontal: 16, color: color.error },
})
