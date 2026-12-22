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
              {item.decisions > 0 && <Text style={[styles.badge, { color: color.accent, borderColor: color.accent }]}>결정 필요 {item.decisions}</Text>}
              {item.unread > 0 && <Text style={[styles.badge, { color: color.done, borderColor: color.done }]}>완료 {item.unread}</Text>}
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
  badge: { fontSize: 12, paddingHorizontal: 7, borderWidth: 1, borderRadius: 9, overflow: 'hidden' },
})
