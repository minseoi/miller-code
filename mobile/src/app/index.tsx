// 첫 화면: 붙은 컴퓨터(호스트)들의 작업 공간을 한 목록으로 늘어놓는다. 줄마다 어느 컴퓨터인지 부제로 보인다.
// 누르면 그 공간의 세션 목록으로 간다.
import { Link, Stack } from 'expo-router'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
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
        <ListSection>
          {hosts.map((host) => <HostSpaces key={host} host={host} />)}
          {!hosts.length && (
            <Link href="/settings" asChild>
              <ListRow
                title={<Text style={{ color: color.accentText, fontWeight: '600' }}>컴퓨터 연결하기</Text>}
                subtitle="설정에서 컴퓨터를 추가하면 그 컴퓨터의 작업 공간이 여기 보입니다"
                left={<Tile tint={color.accentSoft}><PlusIcon color={color.accentText} /></Tile>}
              />
            </Link>
          )}
        </ListSection>
      </ScrollView>
    </>
  )
}

function HostSpaces({ host }: { host: string }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const { connected, error: connectError, name } = useConnection(host)
  const { data, error } = useRemote<Space[]>(host, 'spaces')
  const pc = name || hostLabel(host)
  const where = (
    <View style={styles.where}>
      <Dot color={connected ? color.done : color.muted} />
      <Text style={styles.whereText} numberOfLines={1}>{pc}</Text>
    </View>
  )
  const status = !connected ? connectError || '연결하는 중…' : error || (data && !data.length ? '공유한 작업 공간이 없습니다' : '')
  return (
    <>
      {!!status && <ListRow title={status} subtitle={where} dim left={<Tile><FolderIcon color={color.muted} /></Tile>} />}
      {connected && (data ?? []).map((item) => (
        <Link key={item.path} href={{ pathname: '/space', params: { host, path: item.path, name: item.name } }} asChild>
          <ListRow
            title={item.name}
            titleLines={1}
            subtitle={where}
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
    </>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { paddingTop: 16, paddingBottom: bottomInset(32) },
  where: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  whereText: { flexShrink: 1, fontSize: 13.5, lineHeight: 19, color: color.muted },
  labels: { flexDirection: 'row', gap: 4 },
})
