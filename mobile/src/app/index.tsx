// 첫 화면: 붙은 컴퓨터(호스트)마다 묶어 작업 공간을 늘어놓는다. 묶음 머리에 컴퓨터 이름과 연결 상태가 보인다.
// 누르면 그 공간의 세션 목록으로 간다.
import { Link, Stack } from 'expo-router'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Dot, FolderIcon, GearIcon, ListRow, ListSection, PlusIcon, RoundButton, StatusLabel, Tile } from '../components/list'
import { type Space, hostLabel, useConnection, useHosts, useRemote } from '../remote'
import { type Colors, useColors, useStyles } from '../theme'
import { bottomInset } from '../safe-area'

export default function Home() {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const hosts = useHosts()
  return (
    <>
      <Stack.Screen
        options={{
          title: '작업 공간',
          headerRight: () => (
            <Link href="/settings" asChild>
              <RoundButton label="설정"><GearIcon color={color.text} /></RoundButton>
            </Link>
          ),
        }}
      />
      <ScrollView contentContainerStyle={styles.list}>
        {hosts.map((host) => <HostSpaces key={host} host={host} />)}
        {!hosts.length && (
          <ListSection>
            <Link href="/settings" asChild>
              <ListRow
                title={<Text style={{ color: color.accentText, fontWeight: '600' }}>컴퓨터 연결하기</Text>}
                subtitle="설정에서 컴퓨터를 추가하면 그 컴퓨터의 작업 공간이 여기 보입니다"
                left={<Tile tint={color.accentSoft}><PlusIcon color={color.accentText} /></Tile>}
              />
            </Link>
          </ListSection>
        )}
      </ScrollView>
    </>
  )
}

// 컴퓨터 하나의 묶음. 머리에 컴퓨터 이름과 연결 상태, 작업 공간 추가(+)를 둔다.
// 연결이 끊기면 묶음 머리의 상태로만 알리고, 목록은 받아 둔 것을 흐리게 그대로 둔다.
function HostSpaces({ host }: { host: string }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const { connected, error: connectError, name } = useConnection(host)
  const { data, error } = useRemote<Space[]>(host, 'spaces')
  const pc = name || hostLabel(host)
  const state = connected ? '연결됨' : connectError ? `연결 끊김 · ${connectError}` : '연결하는 중…'
  return (
    <ListSection
      title={(
        <View style={styles.head}>
          <Text style={styles.headName} numberOfLines={1}>{pc}</Text>
          <Dot color={connected ? color.done : connectError ? color.error : color.muted} />
          <Text style={[styles.headState, !connected && !!connectError && { color: color.error }]} numberOfLines={1}>{state}</Text>
        </View>
      )}
      right={connected && (
        <Link href={{ pathname: '/add-space', params: { host } }} asChild>
          <Pressable style={styles.add} hitSlop={8} accessibilityRole="button" accessibilityLabel={`${pc}에 작업 공간 추가`}><PlusIcon color={color.muted} size={18} /></Pressable>
        </Link>
      )}
      footer={connected && error ? error : undefined}
    >
      {(data ?? []).map((item) => (
        <Link key={item.path} href={{ pathname: '/space', params: { host, path: item.path, name: item.name } }} asChild disabled={!connected}>
          <ListRow
            title={item.name}
            titleLines={1}
            subtitle={item.path}
            subtitleLines={1}
            dim={!connected}
            left={<Tile><FolderIcon color={color.text} /></Tile>}
            right={(item.decisions > 0 || item.unread > 0) && (
              <View style={styles.labels}>
                {item.decisions > 0 && <StatusLabel kind="decision">결정 {item.decisions}</StatusLabel>}
                {item.unread > 0 && <StatusLabel kind="done">완료 {item.unread}</StatusLabel>}
              </View>
            )}
          />
        </Link>
      ))}
      {connected && data && !data.length && (
        <Link href={{ pathname: '/add-space', params: { host } }} asChild>
          <ListRow title="작업 공간 추가" subtitle="이 컴퓨터의 폴더를 골라 작업 공간으로 엽니다" left={<Tile><PlusIcon color={color.muted} /></Tile>} />
        </Link>
      )}
      {!data && <ListRow title={connected ? '불러오는 중…' : '아직 받은 작업 공간이 없습니다'} dim chevron={false} />}
    </ListSection>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { paddingTop: 16, paddingBottom: bottomInset(32) },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headName: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: color.text },
  headState: { flexShrink: 1, fontSize: 12, color: color.muted },
  add: { padding: 4 },
  labels: { flexDirection: 'row', gap: 4 },
})
