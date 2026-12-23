// 작업 공간에서 돌고 있는 터미널(Claude 세션과 셸). 누르면 그 터미널을 보고, 새 셸을 열 수 있다.
import { Link } from 'expo-router'
import { useState } from 'react'
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { type LiveTerminal, type State, call, useRemote } from '../remote'
import { type Colors, useStyles } from '../theme'

export function Terminals({ host, space }: { host: string; space: string }) {
  const styles = useStyles(makeStyles)
  const { data, error, reload } = useRemote<LiveTerminal[]>(host, 'tabs:live', space)
  const { data: state } = useRemote<State>(host, 'sessions:list', space)
  const [failure, setFailure] = useState('')
  const title = (t: LiveTerminal, i: number) => state?.tabs[t.attach]?.title || `${t.kind} ${i + 1}`
  const create = () => call(host, 'terminal:create', space, { kind: '터미널' }).then(() => { setFailure(''); reload() }, (err: Error) => setFailure(err.message))
  const kill = (id: number) => call(host, 'terminal:kill', id).then(reload, (err: Error) => setFailure(err.message))

  return (
    <FlatList
      data={data ?? []}
      keyExtractor={(t) => String(t.attach)}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={{ gap: 6 }}>
          <View style={styles.actions}>
            <Pressable style={styles.action} onPress={create}><Text style={styles.actionText}>＋ 터미널</Text></Pressable>
          </View>
          {!!(failure || error) && <Text style={styles.notice}>{failure || error}</Text>}
        </View>
      }
      ListEmptyComponent={data ? <Text style={styles.notice}>열린 터미널이 없습니다</Text> : undefined}
      renderItem={({ item, index }) => (
        <View style={styles.row}>
          <Link href={{ pathname: '/terminal', params: { host, space, terminal: String(item.attach), title: title(item, index) } }} asChild>
            <Pressable style={styles.body}>
              <Text style={styles.name} numberOfLines={1}>{title(item, index)}</Text>
              <Text style={styles.kind}>{item.kind}</Text>
            </Pressable>
          </Link>
          <Pressable style={styles.more} onPress={() => kill(item.attach)} hitSlop={6} accessibilityLabel="터미널 닫기"><Text style={styles.moreText}>✕</Text></Pressable>
        </View>
      )}
    />
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 12, gap: 6 },
  actions: { flexDirection: 'row', gap: 6 },
  action: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: color.bar },
  actionText: { fontSize: 14, color: color.text },
  notice: { padding: 16, color: color.muted, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 8, backgroundColor: color.bar },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 14 },
  name: { flex: 1, fontSize: 16, color: color.text },
  kind: { fontSize: 12, color: color.muted },
  more: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 14 },
  moreText: { fontSize: 15, color: color.muted },
})
