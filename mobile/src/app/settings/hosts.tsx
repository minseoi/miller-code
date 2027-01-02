// 설정 › 컴퓨터: 붙을 컴퓨터 목록과 추가
import { Stack } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { addHost, hostLabel, isHome, isRelayHost, removeHost, useConnection, useHosts } from '../../remote'
import { useStyles } from '../../theme'
import { makeStyles } from '../../components/settings-style'

export default function Hosts() {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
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
      <Stack.Screen options={{ title: '컴퓨터' }} />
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
          <Pressable style={[styles.button, (!address.trim() || busy) && styles.off]} disabled={!address.trim() || busy} onPress={add}>
            <Text style={[styles.buttonText, (!address.trim() || busy) && styles.offText]}>{busy ? '연결 중…' : '추가'}</Text>
          </Pressable>
        </View>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Text style={styles.hint}>Tailscale이 있으면 그 컴퓨터의 tailnet 주소를, 없으면 그 컴퓨터(설정 › 원격, 또는 miller-server pair)에서 만든 연결 코드를 붙여 넣으세요. 연결 코드로 붙으면 내 릴레이를 거치고, 내용은 종단 간 암호화됩니다.</Text>

    </ScrollView>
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
