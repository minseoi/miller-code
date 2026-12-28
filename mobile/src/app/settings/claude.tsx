// 설정 › Claude 계정: 컴퓨터마다 그 컴퓨터의 Claude Code 계정과 남은 사용 한도
import { Stack } from 'expo-router'
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useState } from 'react'
import { LIMIT_NAMES, LOGIN_STEPS, resetText, SWITCH_NOTE, type ClaudeAccount, type ClaudeAccounts, type ClaudeLogin, type SavedClaudeAccount } from '../../../../shared/claude'
import { Menu, type MenuItem, Prompt, type PromptRequest } from '../../components/sheet'
import { ListRow, ListSection } from '../../components/list'
import { call, hostLabel, refreshHosts, useConnection, useHosts, useRemote } from '../../remote'
import { type Colors, useColors, useStyles } from '../../theme'
import { bottomInset } from '../../safe-area'

export default function ClaudeAccountsScreen() {
  const styles = useStyles(makeStyles)
  const hosts = useHosts()
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: 'Claude 계정' }} />
      {hosts.map((host) => <View key={host}><HostAccount host={host} /><SavedAccounts host={host} /></View>)}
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

// 저장해 둔 계정들. 누르면 그 계정으로 바꿀지 묻는다. 길게 누르면 지울지 묻는다.
function SavedAccounts({ host }: { host: string }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const { connected } = useConnection(host)
  const { data, reload } = useRemote<ClaudeAccounts>(host, 'claude:accounts', 'list')
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [prompt, setPrompt] = useState<PromptRequest | null>(null)
  const [pending, setPending] = useState<string | null>(null) // 진행 중인 로그인. 창을 닫으면 호스트에서도 거둔다(끝난 로그인이면 아무 일 없다)
  if (!connected || !data) return null
  // 계정 추가: 호스트가 임시 폴더에서 로그인을 시작하고 주소를 준다. 그 주소를 열어 로그인하고 받은 코드를 붙여 넣는다.
  const addAccount = async () => {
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
        title: `계정 추가\n${LOGIN_STEPS}`,
        action: '추가',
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
  const run = (action: string, id?: string) => {
    setBusy(true)
    setError('')
    call(host, 'claude:accounts', action, id)
      .then(() => { reload(); refreshHosts([host]) }, (err: Error) => setError(err.message))
      .finally(() => setBusy(false))
  }
  const label = (a: SavedClaudeAccount) => a.email ?? a.name ?? a.id
  return (
    <ListSection title="바꿔 쓸 계정" footer={error || SWITCH_NOTE}>
      {data.accounts.map((a) => (
        <ListRow
          key={a.id}
          title={label(a)}
          subtitle={a.plan ?? undefined}
          right={a.current ? <Text style={[styles.value, { color: color.done }]}>사용 중</Text> : undefined}
          chevron={false}
          onPress={a.current || busy ? undefined : () => setMenu({ title: `${label(a)}(으)로 바꿀까요?`, items: [{ label: '바꾸기', onPress: () => run('use', a.id) }] })}
          onLongPress={a.current ? undefined : () => setMenu({ title: `${label(a)}을(를) 목록에서 지울까요?`, items: [{ label: '지우기', danger: true, onPress: () => run('remove', a.id) }] })}
        />
      ))}
      {!data.accounts.length && <ListRow title="아직 넣은 계정이 없습니다. 계정 추가로 넣으세요" dim chevron={false} />}
      {data.loggedIn && !data.currentSaved && <ListRow title={<Text style={{ color: color.accentText }}>{busy ? '저장하는 중…' : '지금 계정 저장'}</Text>} chevron={false} onPress={busy ? undefined : () => run('save')} />}
      <ListRow title={<Text style={{ color: color.accentText }}>{busy && !prompt ? '여는 중…' : '계정 추가'}</Text>} chevron={false} onPress={busy ? undefined : addAccount} />
      <Menu title={menu?.title} items={menu?.items ?? null} onClose={() => setMenu(null)} />
      <Prompt request={prompt} onClose={() => { setPrompt(null); if (pending) call(host, 'claude:accounts', 'login-cancel', pending).catch(() => {}); setPending(null) }} />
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
