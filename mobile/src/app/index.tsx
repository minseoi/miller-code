// 첫 화면: 데스크톱 사이드바와 같은 작업 공간 목록. 누르면 그 공간의 세션 목록으로 간다.
import { Link, Stack } from 'expo-router'
import { FlatList, Pressable, StyleSheet, Text } from 'react-native'
import { type Space, useConnected, useRemote } from '../remote'
import { type Colors, useStyles } from '../theme'

export default function Spaces() {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const connected = useConnected()
  const { data, error } = useRemote<Space[]>('spaces')

  return (
    <>
      <Stack.Screen
        options={{
          title: '작업 공간',
          headerRight: () => (
            <Link href="/settings" asChild>
              <Pressable hitSlop={10}><Text style={styles.headerButton}>설정</Text></Pressable>
            </Link>
          ),
        }}
      />
      {!connected && <Text style={styles.notice}>Miller Code에 연결하는 중…</Text>}
      {!!error && <Text style={styles.notice}>{error}</Text>}
      <FlatList
        data={data ?? []}
        keyExtractor={(s) => s.path}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <Link href={{ pathname: '/space', params: { path: item.path, name: item.name } }} asChild>
            <Pressable style={styles.space}>
              <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
              {item.unread > 0 && <Text style={[styles.circle, { backgroundColor: color.done }]}>{item.unread}</Text>}
              {item.decisions > 0 && <Text style={[styles.circle, { backgroundColor: color.accent }]}>{item.decisions}</Text>}
            </Pressable>
          </Link>
        )}
      />
    </>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 12, gap: 6 },
  headerButton: { paddingHorizontal: 12, fontSize: 15, color: color.accent },
  notice: { padding: 16, color: color.muted, textAlign: 'center' },
  space: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 14, borderRadius: 8, backgroundColor: color.bar },
  name: { flex: 1, fontSize: 16, color: color.text },
  circle: { minWidth: 20, paddingHorizontal: 6, borderRadius: 10, lineHeight: 20, textAlign: 'center', fontSize: 12, fontWeight: '600', color: color.bg, overflow: 'hidden' },
})
