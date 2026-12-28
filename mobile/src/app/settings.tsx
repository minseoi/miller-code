// 설정: 붙을 컴퓨터 목록과 테마
import { Stack } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { type PushState, usePush } from '../push'
import { addHost, hostLabel, isHome, isRelayHost, removeHost, useConnection, useHosts } from '../remote'
import { type Colors, THEMES, setTheme, useStyles, useThemeSetting } from '../theme'
import { bottomInset } from '../safe-area'

export default function Settings() {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const current = useThemeSetting()
  const hosts = useHosts()
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async () => {
    if (busy) return
    setBusy(true)
    try {
      await addHost(address)
      setAddress('')
      setError('')
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: '설정' }} />
      <Text style={styles.heading}>컴퓨터</Text>
      <View style={styles.group}>
        {hosts.map((host) => <HostRow key={host} host={host} />)}
        <View style={styles.addRow}>
          <TextInput
            style={styles.input}
            value={address}
            onChangeText={(text) => { setAddress(text); setError('') }}
            onSubmitEditing={add}
            placeholder="주소 또는 연결 코드"
            placeholderTextColor={color.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
          />
          <Pressable style={[styles.button, (!address.trim() || busy) && { opacity: 0.4 }]} disabled={!address.trim() || busy} onPress={add}>
            <Text style={styles.buttonText}>{busy ? '연결 중…' : '추가'}</Text>
          </Pressable>
        </View>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Text style={styles.hint}>Tailscale이 있으면 그 컴퓨터의 tailnet 주소를, 없으면 그 컴퓨터(설정 › 원격, 또는 miller-server pair)에서 만든 연결 코드를 붙여 넣으세요. 연결 코드로 붙으면 내 릴레이를 거치고, 내용은 종단 간 암호화됩니다.</Text>

      <Notifications hosts={hosts} />

      <Text style={styles.heading}>테마</Text>
      <View style={styles.group}>
        {THEMES.map(([value, label]) => (
          <Pressable key={value} style={styles.row} onPress={() => setTheme(value)} accessibilityRole="radio" accessibilityState={{ checked: current === value }}>
            <Text style={styles.text}>{label}</Text>
            {current === value && <Text style={styles.check}>✓</Text>}
          </Pressable>
        ))}
      </View>
    </ScrollView>
  )
}

const PUSH_HINTS: Record<PushState, string> = {
  loading: '',
  unsupported: '이 브라우저는 푸시 알림을 받지 못합니다.',
  install: '아이폰은 홈 화면에 추가한 웹앱에서만 알림을 받습니다. 공유 › 홈 화면에 추가로 추가한 뒤 거기서 켜세요.',
  denied: '알림이 차단되어 있습니다. 기기 설정 › 알림에서 이 웹앱을 허용하세요.',
  off: '작업 카드가 완료되거나 결정이 필요해지면 알립니다. 컴퓨터가 켜져 있어야 옵니다.',
  on: '작업 카드가 완료되거나 결정이 필요해지면 알립니다. 컴퓨터가 켜져 있어야 옵니다.',
}

// 카드가 완료·결정 필요로 바뀌면 받는 푸시 알림. 웹앱에서만 된다(push.web.ts).
function Notifications({ hosts }: { hosts: string[] }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { state, enable, disable } = usePush(hosts)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (state === 'loading') return null
  const toggle = () => {
    if (busy) return
    setBusy(true)
    ;(state === 'on' ? disable() : enable()).then(() => setError(''), (err: Error) => setError(err.message)).finally(() => setBusy(false))
  }
  const can = state === 'on' || state === 'off'
  return (
    <>
      <Text style={styles.heading}>알림</Text>
      <View style={styles.group}>
        <Pressable style={[styles.row, !can && { opacity: 0.5 }]} disabled={!can || busy} onPress={toggle} accessibilityRole="switch" accessibilityState={{ checked: state === 'on' }}>
          <Text style={styles.text}>푸시 알림</Text>
          <Text style={[styles.small, { color: state === 'on' ? color.done : color.muted }]}>{busy ? '…' : state === 'on' ? '켜짐 · 끄기' : can ? '꺼짐 · 켜기' : '사용할 수 없음'}</Text>
        </Pressable>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Text style={styles.hint}>{PUSH_HINTS[state]}</Text>
    </>
  )
}

function HostRow({ host }: { host: string }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { connected, error, name, via } = useConnection(host)
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.text} numberOfLines={1}>{name || hostLabel(host)}{isHome(host) ? ' (이 웹앱)' : ''}</Text>
        <Text style={[styles.small, { color: connected ? color.done : error ? color.error : color.muted }]} numberOfLines={2}>
          {connected ? (via === 'relay' ? '릴레이로 연결됨' : '연결됨') : error || '연결하는 중…'} · {isRelayHost(host) ? '연결 코드로 등록' : host}
        </Text>
      </View>
      {!isHome(host) && <Pressable hitSlop={8} onPress={() => removeHost(host)}><Text style={styles.remove}>삭제</Text></Pressable>}
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 16, gap: 8, paddingBottom: bottomInset(32) },
  heading: { marginTop: 8, paddingHorizontal: 4, fontSize: 13, fontWeight: '600', color: color.muted },
  group: { borderRadius: 10, overflow: 'hidden', backgroundColor: color.bar },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10 },
  input: { flex: 1, height: 38, paddingHorizontal: 10, fontSize: 15, color: color.text, borderRadius: 8, borderWidth: 1, borderColor: color.line, backgroundColor: color.bg },
  button: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, backgroundColor: color.accent },
  buttonText: { fontSize: 14, fontWeight: '600', color: color.onAccent },
  text: { fontSize: 16, color: color.text },
  small: { fontSize: 12 },
  hint: { paddingHorizontal: 4, fontSize: 12, lineHeight: 17, color: color.muted },
  error: { paddingHorizontal: 4, color: color.error },
  remove: { fontSize: 14, color: color.error },
  check: { fontSize: 16, color: color.accentText },
})
