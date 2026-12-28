// 첫 화면: 붙은 컴퓨터(호스트)마다 공유한 작업 공간을 늘어놓는다. 누르면 그 공간의 세션 목록으로 간다.
import { Link, Stack } from 'expo-router'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { type Space, hostLabel, useConnection, useHosts, useRemote } from '../remote'
import { type Colors, useStyles } from '../theme'

export default function Home() {
  const styles = useStyles(makeStyles)
  const hosts = useHosts()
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
      <ScrollView contentContainerStyle={styles.list}>
        {hosts.map((host) => <HostSpaces key={host} host={host} />)}
        {!hosts.length && (
          <Link href="/settings" asChild>
            <Pressable style={styles.space}><Text style={styles.notice}>설정에서 컴퓨터를 추가하세요</Text></Pressable>
          </Link>
        )}
      </ScrollView>
    </>
  )
}

function HostSpaces({ host }: { host: string }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { connected, error: connectError, name } = useConnection(host)
  const { data, error } = useRemote<Space[]>(host, 'spaces')
  const status = !connected ? connectError || '연결하는 중…' : error || (data && !data.length ? '공유한 작업 공간이 없습니다' : '')
  return (
    <View style={styles.host}>
      <View style={styles.hostRow}>
        <View style={[styles.dot, { backgroundColor: connected ? color.done : color.muted }]} />
        <Text style={styles.hostName} numberOfLines={1}>{name || hostLabel(host)}</Text>
      </View>
      {!!status && <Text style={styles.notice}>{status}</Text>}
      {connected && (data ?? []).map((item) => (
        <Link key={item.path} href={{ pathname: '/space', params: { host, path: item.path, name: item.name } }} asChild>
          <Pressable style={styles.space}>
            <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
            {item.decisions > 0 && <Text style={[styles.circle, { backgroundColor: color.accent, color: color.onAccent }]}>{item.decisions}</Text>}
            {item.unread > 0 && <Text style={[styles.circle, { backgroundColor: color.done }]}>{item.unread}</Text>}
          </Pressable>
        </Link>
      ))}
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 12, gap: 18 },
  headerButton: { paddingHorizontal: 12, fontSize: 15, color: color.accentText },
  host: { gap: 6 },
  hostRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  hostName: { flex: 1, fontSize: 13, fontWeight: '600', color: color.muted },
  notice: { padding: 10, color: color.muted, textAlign: 'center' },
  space: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 14, borderRadius: 8, backgroundColor: color.bar },
  name: { flex: 1, fontSize: 16, color: color.text },
  circle: { minWidth: 20, paddingHorizontal: 6, borderRadius: 10, lineHeight: 20, textAlign: 'center', fontSize: 12, fontWeight: '600', color: color.bg, overflow: 'hidden' },
})
