// 한 작업 공간의 세션 목록. 데스크톱처럼 열린 에픽별로 묶고, 에픽이 없는 세션은 늘 보이는 '에픽 없음' 아래에 둔다.
import { Link, Stack, useLocalSearchParams } from 'expo-router'
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native'
import { type Session, type State, useConnected, useRemote } from '../remote'
import { type Colors, useStyles } from '../theme'

const time = new Intl.DateTimeFormat('ko', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export default function Sessions() {
  const styles = useStyles(makeStyles)
  const connected = useConnected()
  const { path, name } = useLocalSearchParams<{ path: string; name?: string }>()
  const { data, error } = useRemote<State>('state', path)
  const epics = (data?.epics ?? []).filter((e) => !e.closed)
  const known = new Set(epics.map((e) => e.id))
  const sessions = data?.sessions ?? []
  const sections = [...epics, { id: '', title: '에픽 없음' }]
    .map((epic) => ({ title: epic.title, data: sessions.filter((s) => (s.epic && known.has(s.epic) ? s.epic : '') === epic.id) }))

  return (
    <>
      <Stack.Screen options={{ title: name ?? data?.folder ?? '' }} />
      {!connected && <Text style={styles.notice}>Miller Code에 연결하는 중…</Text>}
      {!!error && <Text style={styles.notice}>{error}</Text>}
      <SectionList
        sections={sections}
        keyExtractor={(s) => s.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => <Text style={styles.epic}>{section.title} <Text style={styles.count}>{section.data.length}</Text></Text>}
        renderItem={({ item }) => <SessionRow session={item} space={path} />}
      />
    </>
  )
}

function SessionRow({ session, space }: { session: Session; space: string }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  return (
    <Link href={{ pathname: '/[session]', params: { session: session.id, title: session.title, space } }} asChild>
      <Pressable style={StyleSheet.flatten([styles.session, session.unread > 0 && styles.unread, session.decisions > 0 && styles.decision])}>
        <Text style={styles.title} numberOfLines={2}>{session.title}</Text>
        <View style={styles.info}>
          <Text style={styles.muted}>{time.format(session.updatedAt)}</Text>
          {session.decisions > 0 && <Text style={[styles.badge, { color: color.accent, borderColor: color.accent }]}>결정 필요 {session.decisions}</Text>}
          {session.unread > 0 && <Text style={[styles.badge, { color: color.done, borderColor: color.done }]}>완료 {session.unread}</Text>}
        </View>
      </Pressable>
    </Link>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 12, gap: 6 },
  notice: { padding: 16, color: color.muted, textAlign: 'center' },
  epic: { marginTop: 14, marginBottom: 4, paddingHorizontal: 4, fontSize: 13, fontWeight: '600', color: color.muted },
  count: { fontWeight: '400' },
  session: { padding: 12, borderRadius: 8, backgroundColor: color.bar, gap: 6 },
  unread: { borderWidth: 1, borderColor: color.done },
  decision: { borderWidth: 1, borderColor: color.accent },
  title: { fontSize: 16, color: color.text },
  info: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  muted: { fontSize: 13, color: color.muted },
  badge: { fontSize: 12, paddingHorizontal: 7, borderWidth: 1, borderRadius: 9, overflow: 'hidden' },
})
