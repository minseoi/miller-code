// 설정 › Claude 계정: 컴퓨터마다 그 컴퓨터의 Claude Code 계정과 남은 사용 한도
import { Stack } from 'expo-router'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { LIMIT_NAMES, resetText, type ClaudeAccount } from '../../../../shared/claude'
import { ListRow, ListSection } from '../../components/list'
import { hostLabel, useConnection, useHosts, useRemote } from '../../remote'
import { type Colors, useColors, useStyles } from '../../theme'
import { bottomInset } from '../../safe-area'

export default function ClaudeAccounts() {
  const styles = useStyles(makeStyles)
  const hosts = useHosts()
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: 'Claude 계정' }} />
      {hosts.map((host) => <HostAccount key={host} host={host} />)}
      {!hosts.length && <Text style={styles.empty}>등록한 컴퓨터가 없습니다</Text>}
    </ScrollView>
  )
}

function HostAccount({ host }: { host: string }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const { connected, name } = useConnection(host)
  const { data, error } = useRemote<ClaudeAccount>(host, 'claude:account')
  const problem = !connected ? '연결되어 있지 않습니다' : error || data?.error
  const account = data?.account
  return (
    <ListSection title={name || hostLabel(host)} footer={problem || undefined}>
      {!data && !problem && <ListRow title="읽는 중…" chevron={false} />}
      {account && <ListRow title="계정" right={<Text style={styles.value} numberOfLines={1}>{account.email ?? account.name}</Text>} chevron={false} />}
      {account?.plan && <ListRow title="요금제" right={<Text style={styles.value}>{account.plan}</Text>} chevron={false} />}
      {data?.usage && LIMIT_NAMES.map(([key, label]) => {
        const limit = data.usage![key]
        if (!limit) return null
        const high = limit.used >= 80
        return (
          <ListRow key={key} title={label} right={<Text style={[styles.value, high && { color: color.error }]}>{100 - limit.used}% 남음</Text>} chevron={false}>
            <View style={styles.bar}><View style={[styles.fill, { width: `${limit.used}%`, backgroundColor: high ? color.error : color.accent }]} /></View>
            <Text style={styles.small}>{limit.used}% 사용 · {resetText(limit.resetsAt)}</Text>
          </ListRow>
        )
      })}
    </ListSection>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { paddingTop: 16, paddingBottom: bottomInset(32) },
  value: { maxWidth: 220, fontSize: 15, color: color.muted },
  bar: { height: 6, marginTop: 8, borderRadius: 3, overflow: 'hidden', backgroundColor: color.line },
  fill: { height: '100%', borderRadius: 3 },
  small: { marginTop: 5, fontSize: 12, color: color.muted },
  empty: { padding: 24, textAlign: 'center', color: color.muted },
})
