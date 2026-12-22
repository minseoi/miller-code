// 데스크톱에 열린 이 세션의 터미널을 그대로 보여 주고, 입력을 보낸다.
// 크기(열·행)는 데스크톱 터미널을 따르고, 글자 크기를 화면 폭에 맞춘다. 너무 작아지면 옆으로 스크롤한다.
import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { type TerminalEvent, call, onTerminalEvent, useConnected } from '../remote'
import { type Colors, useStyles } from '../theme'

// 데스크톱 터미널과 같은 색. 앱 테마와 상관없이 늘 어둡다.
const TERMINAL_THEME = { background: '#16181b', foreground: '#d9dce1', cursor: '#e2a65a', selectionBackground: '#3d4652' }
const KEYS: [string, string][] = [['Esc', '\x1b'], ['Tab', '\t'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['Enter', '\r'], ['Ctrl+C', '\x03']]

type Snapshot = { terminal: number; data: string; cols: number; rows: number } | null

const sendInput = (terminal: number | null, data: string, onError: (message: string) => void) => {
  if (terminal !== null) call('input', terminal, data).catch((err: Error) => onError(err.message))
}

export function TerminalPane({ session, space }: { session: string; space?: string }) {
  const styles = useStyles(makeStyles)
  const host = useRef<HTMLDivElement>(null)
  const terminal = useRef<number | null>(null)
  const connected = useConnected()
  const [state, setState] = useState<'loading' | 'none' | 'live' | 'ended'>('loading')
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!connected || !host.current) return
    const term = new Terminal({ fontFamily: 'Menlo, "MesloLGS NF", monospace', fontSize: 11, theme: TERMINAL_THEME, scrollback: 5000 })
    term.open(host.current)
    const fit = (cols: number) => {
      const width = window.innerWidth
      term.options.fontSize = Math.max(7, Math.min(13, Math.floor((width - 8) / (cols * 0.602))))
    }
    // 화면을 받기 전에 온 출력은 모아 두었다가 화면 뒤에 잇는다.
    let ready = false
    const queued: TerminalEvent[] = []
    const apply = (e: TerminalEvent) => {
      if (e.terminal !== terminal.current) return
      if (e.event === 'output') term.write(e.data ?? '')
      else if (e.event === 'resize') { term.resize(e.cols!, e.rows!); fit(e.cols!) }
      else setState('ended')
    }
    const off = onTerminalEvent((e) => (ready ? apply(e) : queued.push(e)))
    setState('loading')
    call<Snapshot>('watch', session).then((snap) => {
      if (!snap) return setState('none')
      terminal.current = snap.terminal
      term.resize(snap.cols, snap.rows)
      fit(snap.cols)
      term.write(snap.data)
      ready = true
      queued.splice(0).forEach(apply)
      setState('live')
    }, (err: Error) => setError(err.message))
    const input = term.onData((data) => sendInput(terminal.current, data, setError))
    return () => {
      off()
      input.dispose()
      call('unwatch').catch(() => {})
      term.dispose()
      terminal.current = null
    }
  }, [session, connected, attempt])

  const send = (data: string) => sendInput(terminal.current, data, setError)
  const open = () => call('open', session, space).then(() => setTimeout(() => setAttempt((n) => n + 1), 800), (err: Error) => setError(err.message))

  return (
    <View style={styles.page}>
      <ScrollView horizontal style={styles.screen} contentContainerStyle={{ flexGrow: 1 }}>
        <div ref={host} style={{ padding: 4, minWidth: '100%' }} />
      </ScrollView>
      {state === 'none' && (
        <View style={styles.empty}>
          <Text style={styles.muted}>데스크톱에 이 세션의 탭이 열려 있지 않습니다.</Text>
          <Pressable style={styles.button} onPress={open}><Text style={styles.buttonText}>데스크톱에서 열기</Text></Pressable>
        </View>
      )}
      {state === 'ended' && <Text style={[styles.muted, styles.notice]}>터미널이 닫혔습니다.</Text>}
      {!!error && <Text style={[styles.error, styles.notice]}>{error}</Text>}
      {state === 'live' && (
        <View style={styles.bar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.keys}>
            {KEYS.map(([label, keys]) => (
              <Pressable key={label} style={styles.key} onPress={() => send(keys)}><Text style={styles.keyText}>{label}</Text></Pressable>
            ))}
          </ScrollView>
          <View style={styles.compose}>
            <TextInput
              style={styles.input}
              value={text}
              onChangeText={setText}
              placeholder="입력"
              placeholderTextColor="#6d747d"
              autoCapitalize="none"
              autoCorrect={false}
              multiline
            />
            <Pressable style={styles.button} onPress={() => { send(text + '\r'); setText('') }}><Text style={styles.buttonText}>보내기</Text></Pressable>
          </View>
        </View>
      )}
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { flex: 1, backgroundColor: TERMINAL_THEME.background },
  screen: { flex: 1 },
  empty: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', gap: 12, padding: 24, backgroundColor: color.bg },
  notice: { padding: 8, textAlign: 'center' },
  muted: { color: color.muted, textAlign: 'center' },
  error: { color: color.error },
  bar: { gap: 6, padding: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#33383e', backgroundColor: '#1e2125' },
  keys: { gap: 6 },
  key: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: '#282c31' },
  keyText: { fontSize: 13, color: '#d9dce1' },
  compose: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  input: { flex: 1, minHeight: 38, maxHeight: 120, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, fontFamily: 'Menlo, monospace', color: '#d9dce1', borderRadius: 8, backgroundColor: '#16181b' },
  button: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, backgroundColor: color.accent },
  buttonText: { fontSize: 14, fontWeight: '600', color: color.onAccent },
})
