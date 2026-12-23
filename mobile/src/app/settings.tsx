// 설정: 붙을 컴퓨터 목록과 테마
import { Stack } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { addHost, hostLabel, isHome, removeHost, useConnection, useHosts } from '../remote'
import { type Colors, THEMES, setTheme, useStyles, useThemeSetting } from '../theme'

export default function Settings() {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const current = useThemeSetting()
  const hosts = useHosts()
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const add = () => {
    try {
      addHost(address)
      setAddress('')
      setError('')
    } catch (err) {
      setError((err as Error).message)
    }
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
            placeholder="컴퓨터.tailnet.ts.net"
            placeholderTextColor={color.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
          />
          <Pressable style={[styles.button, !address.trim() && { opacity: 0.4 }]} disabled={!address.trim()} onPress={add}>
            <Text style={styles.buttonText}>추가</Text>
          </Pressable>
        </View>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Text style={styles.hint}>그 컴퓨터에서 원격 접속을 켜고 `tailscale serve`로 연 주소입니다. 같은 Tailscale 계정의 기기만 붙을 수 있습니다.</Text>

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

function HostRow({ host }: { host: string }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { connected, error, name } = useConnection(host)
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.text} numberOfLines={1}>{name || hostLabel(host)}{isHome(host) ? ' (이 웹앱)' : ''}</Text>
        <Text style={[styles.small, { color: connected ? color.done : error ? color.error : color.muted }]} numberOfLines={2}>
          {connected ? '연결됨' : error || '연결하는 중…'} · {host}
        </Text>
      </View>
      {!isHome(host) && <Pressable hitSlop={8} onPress={() => removeHost(host)}><Text style={styles.remove}>삭제</Text></Pressable>}
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 16, gap: 8 },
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
  check: { fontSize: 16, color: color.accent },
})
