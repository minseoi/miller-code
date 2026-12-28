// 호스트의 터미널을 그대로 보여 주고, 입력을 보낸다. 세션(session)으로 주면 그 세션이 도는 터미널을 찾는다.
// 터미널 크기는 마지막으로 입력한 기기를 따른다: 휴대폰에서 입력하면 휴대폰 화면에 맞춘 크기로 바뀐다.
// 다른 기기의 크기일 때는 글자 크기를 화면 폭에 맞추고, 너무 작아지면 옆으로 스크롤한다.
import '@xterm/xterm/css/xterm.css'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { TERMINAL_THEME } from '../../../shared/board'
import { type Snapshot, type State, type TerminalEvent, call, onTerminalEvent, rememberedValue, useConnected } from '../remote'
import { type Colors, useStyles } from '../theme'
import { Loading } from './loading'

const KEYS: [string, string][] = [['Esc', '\x1b'], ['Tab', '\t'], ['⇧Tab', '\x1b[Z'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['Enter', '\r'], ['Ctrl+C', '\x03']]
const FONT = 11 // 휴대폰이 크기를 맡을 때의 글자 크기
// 글자 크기에 대한 칸 크기의 비. 터미널을 열면 실제로 잰 값으로 바꾼다.
const cell = { width: 0.602, height: 1.18 }

// xterm은 터치로 스크롤하지 못한다. 손가락을 세로로 끌면 지난 출력을 줄 단위로 넘기고,
// 튕기고 놓으면 조금 더 미끄러지다 멈춘다. 가로로 끌면 손대지 않아 바깥의 가로 스크롤이 그대로 돈다.
// 움직이지 않고 0.5초 누르고 있으면 onHold를 부른다(글자 선택 화면 열기).
function touchScroll(el: HTMLElement, term: Terminal, onHold: () => void) {
  let hold = 0
  let lastY = 0
  let lastT = 0
  let carry = 0 // 한 줄이 안 되는 남은 거리(px)
  let velocity = 0 // px/ms, 아래로 끌면 +
  let axis: 'none' | 'y' | 'x' = 'none'
  let startX = 0
  let startY = 0
  let frame = 0
  const lineHeight = () => (term.options.fontSize ?? FONT) * cell.height
  const move = (dy: number) => {
    carry += dy
    const lines = Math.trunc(carry / lineHeight())
    if (lines) {
      term.scrollLines(-lines)
      carry -= lines * lineHeight()
    }
  }
  const start = (e: TouchEvent) => {
    cancelAnimationFrame(frame)
    const t = e.touches[0]
    startX = t.clientX
    startY = lastY = t.clientY
    lastT = e.timeStamp
    velocity = 0
    carry = 0
    axis = 'none'
    clearTimeout(hold)
    hold = window.setTimeout(() => { axis = 'x'; onHold() }, 500) // 길게 누른 뒤에는 끌어도 스크롤하지 않는다
  }
  const drag = (e: TouchEvent) => {
    const t = e.touches[0]
    if (axis === 'none') {
      const dx = Math.abs(t.clientX - startX)
      const dy = Math.abs(t.clientY - startY)
      if (dx < 6 && dy < 6) return
      clearTimeout(hold)
      axis = dy > dx ? 'y' : 'x'
    }
    if (axis !== 'y') return
    e.preventDefault()
    const dy = t.clientY - lastY
    const dt = Math.max(1, e.timeStamp - lastT)
    velocity = 0.8 * (dy / dt) + 0.2 * velocity
    lastY = t.clientY
    lastT = e.timeStamp
    move(dy)
  }
  const end = () => {
    clearTimeout(hold)
    if (axis !== 'y' || Math.abs(velocity) < 0.1) return
    let prev = performance.now()
    const glide = (now: number) => {
      const dt = now - prev
      prev = now
      move(velocity * dt)
      velocity *= Math.pow(0.996, dt) // iOS 스크롤 감속과 비슷하게
      if (Math.abs(velocity) > 0.02) frame = requestAnimationFrame(glide)
    }
    frame = requestAnimationFrame(glide)
  }
  el.addEventListener('touchstart', start, { passive: true, capture: true })
  el.addEventListener('touchmove', drag, { passive: false, capture: true })
  el.addEventListener('touchend', end, { capture: true })
  return () => {
    clearTimeout(hold)
    cancelAnimationFrame(frame)
    el.removeEventListener('touchstart', start, { capture: true })
    el.removeEventListener('touchmove', drag, { capture: true })
    el.removeEventListener('touchend', end, { capture: true })
  }
}

// 터미널 내용을 글자로 꺼낸다(최근 1000줄). 화면 폭 때문에 접힌 줄은 다시 잇는다.
function bufferText(term: Terminal) {
  const buffer = term.buffer.active
  const lines: string[] = []
  for (let i = Math.max(0, buffer.length - 1000); i < buffer.length; i++) {
    const line = buffer.getLine(i)
    if (!line) continue
    const text = line.translateToString(true)
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text
    else lines.push(text)
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines.join('\n')
}

// active: 지금 보이는지. 숨긴 채로 미리 붙여 둘 때는 false다(보드를 보는 동안 휴대폰이 터미널 크기를 가져가지 않게).
// onReady: 화면을 받았거나(또는 열린 터미널이 없다고 알았거나) 해서 더 기다릴 것이 없을 때 한 번 불린다.
export type TerminalTarget = { host: string; space: string; session?: string; terminal?: number; active?: boolean; onReady?: () => void }

export function TerminalPane({ host, space, session, terminal: given, active = true, onReady }: TerminalTarget) {
  const styles = useStyles(makeStyles)
  const activeRef = useRef(active)
  useEffect(() => { activeRef.current = active }, [active])
  const screen = useRef<HTMLDivElement>(null)
  const area = useRef({ width: 0, height: 0 })
  const terminal = useRef<number | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const connected = useConnected(host)
  const [state, setState] = useState<'loading' | 'none' | 'live' | 'ended'>('loading')
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState(false) // 화면을 받고 휴대폰 크기로 다시 그려진 뒤
  const termRef = useRef<Terminal | null>(null)
  const [selecting, setSelecting] = useState<string | null>(null) // 글자 선택 화면에 보일 내용
  const openSelect = () => { if (termRef.current) setSelecting(bufferText(termRef.current)) }
  const openSelectRef = useRef(openSelect)
  useEffect(() => { openSelectRef.current = openSelect })

  const send = (data: string) => {
    if (terminal.current !== null) call(host, 'terminal:write', terminal.current, data).catch((err: Error) => setError(err.message))
  }
  // 이 화면에 맞는 크기를 알린다. 호스트는 기억해 두었다가 이 기기가 크기를 맡으면 이 크기로 바꾼다.
  const report = async () => {
    const { width, height } = area.current
    if (terminal.current === null || !width || !height) return
    const cols = Math.max(20, Math.floor((width - 8) / (FONT * cell.width)))
    const rows = Math.max(8, Math.floor((height - 8) / (FONT * cell.height)))
    await call(host, 'terminal:resize', terminal.current, cols, rows).catch(() => {})
  }
  // 휴대폰에서 터미널을 보는 동안은 휴대폰이 크기를 맡는다: 열 때, 앱으로 돌아올 때 바로 휴대폰 화면에 맞춘다.
  // 입력할 때까지 기다리면 그동안 다른 기기 크기의 작은 글자로 보인다. 다른 기기에서 입력하면 그 기기가 다시 가져간다.
  const claim = async () => {
    await report()
    if (terminal.current !== null) call(host, 'terminal:claim', terminal.current).catch(() => {})
  }
  // 화면 폭이 바뀌면(돌리기 등) 호스트의 답을 기다리지 않고 지금 칸 수에 글자 크기부터 맞춘다.
  const refit = useRef(() => {})

  useEffect(() => {
    if (!connected || !screen.current) return
    let alive = true
    const term = new Terminal({ fontFamily: 'Menlo, "MesloLGS NF", monospace', fontSize: FONT, theme: TERMINAL_THEME, scrollback: 5000 })
    term.open(screen.current)
    const measured = (term as any)._core?._renderService?.dimensions?.css?.cell // 공개 API가 없어 내부 값을 읽는다
    if (measured?.width) Object.assign(cell, { width: measured.width / FONT, height: measured.height / FONT })
    const fit = (cols: number) => {
      term.options.fontSize = Math.max(7, Math.min(13, Math.floor((area.current.width - 8) / (cols * cell.width))))
    }
    refit.current = () => fit(term.cols)
    termRef.current = term
    const stopTouch = touchScroll(screen.current, term, () => openSelectRef.current())
    // 화면을 받기 전에 온 출력은 모아 두었다가, 화면에 이미 담긴 번호(seq)를 넘는 것만 잇는다.
    let shown = -1
    let lastOutput = 0
    const queued: TerminalEvent[] = []
    const apply = (e: TerminalEvent) => {
      if (e.terminal !== terminal.current) return
      if (e.event === 'output') { if ((e.seq ?? Infinity) > shown) { term.write(e.data ?? ''); lastOutput = Date.now() } }
      else if (e.event === 'resize') { term.resize(e.cols!, e.rows!); fit(e.cols!) }
      else if (e.event === 'exit') setState('ended')
    }
    const off = onTerminalEvent(host, (e) => (shown >= 0 ? apply(e) : queued.push(e)))
    setState('loading')
    setSettled(false)
    setError('')
    const find = async () => {
      if (given !== undefined) return given
      // 작업 공간 화면이 받아 둔 세션 목록에 이 세션의 터미널이 있으면 다시 묻지 않는다(세션 목록은 호스트에서 오래 걸릴 수 있다).
      const known = rememberedValue<State>(host, 'sessions:list', space)
      const hit = known && Object.entries(known.tabs).find(([, tab]) => tab.session === session)
      if (hit) return Number(hit[0])
      const live = await call<State>(host, 'sessions:list', space)
      const found = Object.entries(live.tabs).find(([, tab]) => tab.session === session)
      return found ? Number(found[0]) : null
    }
    find().then(async (id) => {
      if (!alive) return
      if (id === null) return setState('none')
      terminal.current = id
      const snap = await call<Snapshot | null>(host, 'terminal:subscribe', id)
      if (!alive) return
      if (!snap) return setState(given !== undefined ? 'ended' : 'none')
      term.resize(snap.cols, snap.rows)
      fit(snap.cols)
      term.write(snap.data)
      shown = snap.seq
      queued.splice(0).forEach(apply)
      setState('live')
      // 세션에 들어오면 숨겨 둔 채로도 바로 휴대폰 크기를 맡는다. 크기가 바뀌면 Claude가 화면을 통째로 다시 그리는데,
      // 그 동안(출력이 0.3초 멈출 때까지, 길어도 1초) '터미널 여는 중'을 덮어 두어 검은 화면이 보이지 않게 한다.
      // Claude가 일하는 중이면 도는 표시가 계속 출력을 내서 멈추지 않으므로 오래 기다리지 않는다.
      lastOutput = Date.now()
      await claim()
      const started = Date.now()
      while (alive && Date.now() - lastOutput < 300 && Date.now() - started < 1000) await new Promise((done) => setTimeout(done, 100))
      if (alive) setSettled(true)
    }).catch((err: Error) => alive && setError(err.message))
    const input = term.onData(send)
    const back = () => { if (document.visibilityState === 'visible' && shown >= 0) claim() }
    document.addEventListener('visibilitychange', back)
    return () => {
      alive = false
      off()
      document.removeEventListener('visibilitychange', back)
      stopTouch()
      refit.current = () => {}
      input.dispose()
      if (terminal.current !== null) call(host, 'terminal:unsubscribe', terminal.current).catch(() => {})
      term.dispose()
      terminal.current = null
    }
  }, [host, space, session, given, connected, attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  // 숨겨 두었던 터미널을 보이면 그때 휴대폰이 크기를 맡는다.
  useEffect(() => { if (active && state === 'live') claim() }, [active]) // eslint-disable-line react-hooks/exhaustive-deps
  const readyCalled = useRef(false)
  useEffect(() => {
    if (readyCalled.current || ((state === 'loading' || (state === 'live' && !settled)) && !error)) return
    readyCalled.current = true
    onReady?.()
  }, [state, settled, error]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = () => call(host, 'sessions:open', space, session).then(() => setAttempt((n) => n + 1), (err: Error) => setError(err.message))

  // 고른 이미지를 호스트에 올리고 그 경로를 입력한다. Claude가 경로의 이미지를 읽는다.
  const upload = async (file: File | undefined) => {
    if (!file) return
    try {
      const base64 = await new Promise<string>((done, fail) => {
        const reader = new FileReader()
        reader.onload = () => done(String(reader.result).replace(/^data:[^,]*,/, ''))
        reader.onerror = () => fail(new Error('이미지를 읽지 못했습니다'))
        reader.readAsDataURL(file)
      })
      const ext = /\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1] ?? 'png'
      const path = await call<string>(host, 'files:upload', space, base64, ext)
      send(`${/\s/.test(path) ? `'${path}'` : path} `)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <View style={styles.page}>
      <ScrollView
        horizontal
        style={styles.screen}
        contentContainerStyle={{ flexGrow: 1 }}
        onLayout={(e) => { area.current = { width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height }; refit.current(); report() }}
      >
        <div ref={screen} style={{ padding: 4, minWidth: '100%', touchAction: 'pan-x' }} />
      </ScrollView>
      {state === 'none' && (
        <View style={styles.empty}>
          <Text style={styles.muted}>이 세션이 열린 터미널이 없습니다.</Text>
          <Pressable style={styles.button} onPress={open}><Text style={styles.buttonText}>터미널에서 열기</Text></Pressable>
        </View>
      )}
      {(state === 'loading' || (state === 'live' && !settled)) && !error && <View style={styles.cover}><Loading host={host} label="터미널 여는 중" keepBar /></View>}
      {state === 'ended' && <Text style={[styles.muted, styles.notice]}>터미널이 닫혔습니다.</Text>}
      {!!error && <Text style={[styles.error, styles.notice]}>{error}</Text>}
      {selecting !== null && <SelectText text={selecting} onClose={() => setSelecting(null)} />}
      {state === 'live' && selecting === null && (
        <View style={styles.bar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.keys}>
            {KEYS.map(([label, keys]) => (
              <Pressable key={label} style={styles.key} onPress={() => send(keys)}><Text style={styles.keyText}>{label}</Text></Pressable>
            ))}
            <Pressable style={styles.key} onPress={() => picker.current?.click()}><Text style={styles.keyText}>이미지</Text></Pressable>
            <Pressable style={styles.key} onPress={openSelect}><Text style={styles.keyText}>선택·복사</Text></Pressable>
          </ScrollView>
          <input ref={picker} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
          <View style={styles.compose}>
            <TextInput
              style={styles.input}
              value={text}
              onChangeText={setText}
              placeholder="입력"
              placeholderTextColor="#8f857a"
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

// 글자 선택 화면: 터미널 내용을 보통 글자로 보여 준다. 길게 눌러 iOS 선택 손잡이로 골라 복사하거나, 전체를 복사한다.
function SelectText({ text, onClose }: { text: string; onClose: () => void }) {
  const styles = useStyles(makeStyles)
  const [copied, setCopied] = useState(false)
  const scroller = useRef<{ scrollToEnd: (options: { animated: boolean }) => void } | null>(null)
  const copyAll = () => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {})
  return (
    <View style={styles.select}>
      <View style={styles.selectHead}>
        <Text style={styles.selectTitle}>길게 눌러 골라 복사하세요</Text>
        <Pressable style={styles.key} onPress={copyAll}><Text style={styles.keyText}>{copied ? '복사했습니다' : '전체 복사'}</Text></Pressable>
        <Pressable style={[styles.button, { paddingVertical: 6 }]} onPress={onClose}><Text style={styles.buttonText}>닫기</Text></Pressable>
      </View>
      <ScrollView ref={scroller as never} style={{ flex: 1 }} contentContainerStyle={{ padding: 10 }} onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}>
        <Text selectable style={styles.selectText}>{text || '(내용 없음)'}</Text>
      </ScrollView>
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  select: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: TERMINAL_THEME.background },
  selectHead: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#37312c', backgroundColor: '#1d1a17' },
  selectTitle: { flex: 1, fontSize: 13, color: '#a69c91' },
  selectText: { fontFamily: 'Menlo, monospace', fontSize: 12, lineHeight: 17, color: '#e9e2d8', userSelect: 'text' } as object,
  page: { flex: 1, backgroundColor: TERMINAL_THEME.background },
  screen: { flex: 1 },
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: color.grouped },
  empty: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', gap: 12, padding: 24, backgroundColor: color.bg },
  notice: { padding: 8, textAlign: 'center' },
  muted: { color: color.muted, textAlign: 'center' },
  error: { color: color.error },
  bar: { gap: 6, padding: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#37312c', backgroundColor: '#1d1a17' },
  keys: { gap: 6 },
  key: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: '#262220' },
  keyText: { fontSize: 13, color: '#e9e2d8' },
  compose: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  input: { flex: 1, minHeight: 38, maxHeight: 120, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15, fontFamily: 'Menlo, monospace', color: '#e9e2d8', borderRadius: 8, backgroundColor: '#16181b' },
  button: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, backgroundColor: color.accent },
  buttonText: { fontSize: 14, fontWeight: '600', color: color.onAccent },
})
