// 설정 › Claude 계정: 컴퓨터마다 그 컴퓨터에 등록한 Claude 계정들. 하나를 골라 그 컴퓨터의 Claude 로그인을 바꾸고,
// 계정 등록으로 더 넣는다. 아래에는 지금 쓰는 계정의 남은 사용 한도.
import { Stack } from 'expo-router'
import { useState } from 'react'
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import { LIMIT_NAMES, LOGIN_STEPS, resetText, SWITCH_NOTE, type ClaudeAccount, type ClaudeAccounts, type ClaudeLogin, type SavedClaudeAccount } from '../../../../shared/claude'
import { ListRow, ListSection } from '../../components/list'
import { Menu, type MenuItem, Prompt, type PromptRequest } from '../../components/sheet'
import { call, hostLabel, refreshHosts, useConnection, useHosts, useRemote } from '../../remote'
import { bottomInset } from '../../safe-area'
import { type Colors, font, radius, useColors, useStyles } from '../../theme'

export default function ClaudeAccountsScreen() {
  const styles = useStyles(makeStyles)
  const hosts = useHosts()
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: 'Claude 계정' }} />
      {hosts.map((host) => <HostAccounts key={host} host={host} />)}
      {!hosts.length && <Text style={styles.empty}>등록한 컴퓨터가 없습니다</Text>}
    </ScrollView>
  )
}

function HostAccounts({ host }: { host: string }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const { connected, name } = useConnection(host)
  const pc = name || hostLabel(host)
  const { data: list, reload } = useRemote<ClaudeAccounts>(host, 'claude:accounts', 'list')
  const { data: info } = useRemote<ClaudeAccount>(host, 'claude:account')
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null)
  const [prompt, setPrompt] = useState<PromptRequest | null>(null)
  const [pending, setPending] = useState<string | null>(null) // 진행 중인 등록. 창을 닫으면 호스트에서도 거둔다(끝난 등록이면 아무 일 없다)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = (action: string, id?: string) => {
    setBusy(true)
    setError('')
    call(host, 'claude:accounts', action, id)
      .then(() => { reload(); refreshHosts([host]) }, (err: Error) => setError(err.message))
      .finally(() => setBusy(false))
  }
  // 계정 등록: 호스트가 임시 폴더에서 로그인을 시작하고 주소를 준다. 그 주소에서 로그인하고 받은 코드를 붙여 넣는다.
  const register = async () => {
    setBusy(true)
    setError('')
    // 아이폰 사파리는 누른 순간이 지나 연 창을 막는다. 누를 때 빈 창부터 열어 두고 주소를 받으면 채운다.
    const tab = Platform.OS === 'web' ? window.open('', '_blank') : null
    try {
      const login = await call<ClaudeLogin>(host, 'claude:accounts', 'login')
      if (tab) tab.location.href = login.url
      else Linking.openURL(login.url).catch(() => {})
      setPending(login.login)
      setPrompt({
        title: `${pc}에 계정 등록\n${LOGIN_STEPS}`,
        action: '등록',
        placeholder: '코드',
        submit: async (code) => {
          await call(host, 'claude:accounts', 'login-code', login.login, code)
          reload()
        },
      })
    } catch (err) {
      tab?.close()
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const label = (a: SavedClaudeAccount) => a.email ?? a.name ?? a.id
  const problem = !connected ? '연결되어 있지 않습니다' : error
  const usage = info?.usage
  return (
    <View>
      <ListSection title={pc} footer={problem || SWITCH_NOTE}>
        {connected && !list && <ListRow title="읽는 중…" dim chevron={false} />}
        {list?.accounts.map((a) => (
          <ListRow
            key={a.id}
            title={label(a)}
            subtitle={a.plan ?? undefined}
            right={a.current ? <Text style={styles.check}>✓</Text> : undefined}
            chevron={false}
            onPress={a.current || busy ? undefined : () => setMenu({ title: `${pc}의 Claude를 ${label(a)}(으)로 바꿀까요?`, items: [{ label: '바꾸기', onPress: () => run('use', a.id) }] })}
            onLongPress={a.current ? undefined : () => setMenu({ title: `${label(a)}을(를) ${pc}에서 지울까요?`, items: [{ label: '지우기', danger: true, onPress: () => run('remove', a.id) }] })}
          >
            {/* 지금 쓰는 계정은 그 줄 안에 남은 사용 한도까지 담아 계정·요금제·한도를 한 덩어리로 보인다 */}
            {a.current && usage ? <Limits usage={usage} /> : a.current && info?.error ? <Text style={styles.small}>{info.error}</Text> : null}
          </ListRow>
        ))}
        {list && !list.accounts.length && <ListRow title="등록한 계정이 없습니다" dim chevron={false} />}
        {connected && <ListRow title={<Text style={{ color: color.accentText }}>{busy && !prompt ? '여는 중…' : '＋ 계정 등록'}</Text>} chevron={false} onPress={busy ? undefined : register} />}
      </ListSection>
      <Menu title={menu?.title} items={menu?.items ?? null} onClose={() => setMenu(null)} />
      <Prompt request={prompt} onClose={() => { setPrompt(null); if (pending) call(host, 'claude:accounts', 'login-cancel', pending).catch(() => {}); setPending(null) }} />
    </View>
  )
}

// 계정 줄 안의 남은 사용 한도: 이름과 남은 비율, 막대, 초기화 시각
function Limits({ usage }: { usage: NonNullable<ClaudeAccount['usage']> }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  return (
    <View style={styles.limits}>
      {LIMIT_NAMES.map(([key, name]) => {
        const limit = usage[key]
        if (!limit) return null
        const high = limit.used >= 80
        return (
          <View key={key}>
            <View style={styles.limitHead}>
              <Text style={styles.limitName}>{name}</Text>
              <Text style={[styles.limitLeft, high && { color: color.error }]}>{100 - limit.used}% 남음</Text>
            </View>
            <View style={styles.bar}><View style={[styles.fill, { width: `${limit.used}%`, backgroundColor: high ? color.error : color.accent }]} /></View>
            <Text style={styles.small}>{resetText(limit.resetsAt)}</Text>
          </View>
        )
      })}
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { paddingTop: 16, paddingBottom: bottomInset(32) },
  value: { maxWidth: 220, fontSize: 15, color: color.muted },
  check: { alignSelf: 'flex-start', paddingTop: 2, fontSize: 17, fontWeight: '600', color: color.accentText }, // 줄이 길어도 계정 이름 옆에
  limits: { gap: 12, marginTop: 12 },
  limitHead: { flexDirection: 'row', justifyContent: 'space-between' },
  limitName: { fontSize: font.meta, color: color.text },
  limitLeft: { fontSize: font.meta, color: color.muted },
  bar: { height: 6, marginTop: 6, borderRadius: radius.full, overflow: 'hidden', backgroundColor: color.line },
  fill: { height: '100%', borderRadius: 3 },
  small: { marginTop: 4, fontSize: font.caption, color: color.muted },
  empty: { padding: 24, textAlign: 'center', color: color.muted },
})
