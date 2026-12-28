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
// 움직이지 않고 0.5초 누르고 있으면 그 자리부터 글자를 고른다(onSelect start). 이어서 끌면 고른 범위를 늘리고(move), 떼면 end.
type SelectStep = (step: 'start' | 'move' | 'end' | 'cancel', x: number, y: number) => void
function touchScroll(el: HTMLElement, term: Terminal, onSelect: SelectStep) {
  let hold = 0
  let lastY = 0
  let lastT = 0
  let carry = 0 // 한 줄이 안 되는 남은 거리(px)
  let velocity = 0 // px/ms, 아래로 끌면 +
  let axis: 'none' | 'y' | 'x' | 'select' = 'none'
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
    onSelect('cancel', 0, 0) // 새로 누르면 고른 것을 푼다
    hold = window.setTimeout(() => { axis = 'select'; onSelect('start', startX, startY) }, 500) // 길게 누른 뒤에는 끌면 범위를 고른다
  }
  const drag = (e: TouchEvent) => {
    const t = e.touches[0]
    if (axis === 'select') { e.preventDefault(); onSelect('move', t.clientX, t.clientY); return }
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
  const end = (e: TouchEvent) => {
    clearTimeout(hold)
    if (axis === 'select') { e.preventDefault(); onSelect('end', 0, 0); return }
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

// 화면 좌표가 가리키는 칸(버퍼 기준 줄). 위·아래 끝을 넘어 끌면 한 줄씩 스크롤해 범위를 넓힌다.
function cellAt(term: Terminal, x: number, y: number) {
  const screen = term.element?.querySelector('.xterm-screen')
  if (!screen) return null
  const rect = screen.getBoundingClientRect()
  const w = rect.width / term.cols
  const h = rect.height / term.rows
  if (y < rect.top) term.scrollLines(-1)
  else if (y > rect.bottom) term.scrollLines(1)
  const col = Math.max(0, Math.min(term.cols - 1, Math.floor((x - rect.left) / w)))
  const row = Math.max(0, Math.min(term.rows - 1, Math.floor((y - rect.top) / h)))
  return { col, row: row + term.buffer.active.viewportY }
}

// 그 칸의 낱말(공백이 아닌 글자 묶음) 시작·끝 칸. 공백이면 그 칸 하나.
function wordAt(term: Terminal, col: number, row: number): [number, number] {
  const line = term.buffer.active.getLine(row)
  if (!line) return [col, col]
  const blank = (c: number) => !(line.getCell(c)?.getChars() ?? '').trim()
  if (blank(col)) return [col, col]
  let from = col
  let to = col
  while (from > 0 && !blank(from - 1)) from--
  while (to < term.cols - 1 && !blank(to + 1)) to++
  return [from, to]
}

type Cell = { col: number; row: number } // row는 버퍼 기준 줄
const before = (a: Cell, b: Cell) => a.row < b.row || (a.row === b.row && a.col <= b.col)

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
  // 터미널 화면 그대로 고르기(Orca와 같은 방식): 길게 누르면 그 낱말, 끌면 범위를 늘린다. xterm이 직접 칠한다.
  // 떼면 양 끝에 손잡이가 생겨 끌어서 고칠 수 있고, 선택 바로 위(자리가 없으면 아래)에 복사 메뉴가 뜬다.
  const page = useRef<HTMLElement | null>(null)
  const [picked, setPicked] = useState<'none' | 'dragging' | 'done'>('none')
  const [copied, setCopied] = useState(false)
  const anchor = useRef({ col: 0, row: 0, end: 0 }) // 처음 고른 낱말: 시작 칸, 줄, 끝 칸(포함)
  const sel = useRef<{ start: Cell; end: Cell } | null>(null)
  // 손잡이와 메뉴 자리(이 화면 기준 px). 스크롤하거나 다시 그려질 때마다 다시 잰다.
  const [marks, setMarks] = useState<{ start: { x: number; y: number }; end: { x: number; y: number }; h: number; top: number; bottom: number; width: number } | null>(null)
  const place = () => {
    const term = termRef.current
    const s = sel.current
    const box = term?.element?.querySelector('.xterm-screen')?.getBoundingClientRect()
    const base = page.current?.getBoundingClientRect()
    if (!term || !s || !box || !base) return setMarks(null)
    const w = box.width / term.cols
    const h = box.height / term.rows
    const top = term.buffer.active.viewportY
    const at = (c: Cell, right: boolean) => ({ x: box.left - base.left + (c.col + (right ? 1 : 0)) * w, y: box.top - base.top + (c.row - top) * h })
    setMarks({ start: at(s.start, false), end: at(s.end, true), h, top: box.top - base.top, bottom: box.bottom - base.top, width: base.width })
  }
  const placeRef = useRef(place)
  useEffect(() => { placeRef.current = place })
  const apply = (start: Cell, end: Cell) => {
    const term = termRef.current
    if (!term) return
    const [a, b] = before(start, end) ? [start, end] : [end, start]
    sel.current = { start: a, end: b }
    term.select(a.col, a.row, (b.row - a.row) * term.cols + b.col - a.col + 1)
    place()
  }
  const clear = () => {
    termRef.current?.clearSelection()
    sel.current = null
    setMarks(null)
    setPicked('none')
  }
  const selectStep = useRef<SelectStep>(() => {})
  const doSelect: SelectStep = (step, x, y) => {
    const term = termRef.current
    if (!term) return
    if (step === 'cancel') { if (picked !== 'none') clear(); return }
    if (step === 'end') { setPicked(sel.current ? 'done' : 'none'); place(); return }
    const at = cellAt(term, x, y)
    if (!at) return
    if (step === 'start') {
      const [from, to] = wordAt(term, at.col, at.row)
      anchor.current = { col: from, row: at.row, end: to }
      apply({ col: from, row: at.row }, { col: to, row: at.row })
      setPicked('dragging')
      navigator.vibrate?.(10)
      return
    }
    const a = anchor.current
    if (before(at, { col: a.col, row: a.row })) apply(at, { col: a.end, row: a.row })
    else apply({ col: a.col, row: a.row }, before(at, { col: a.end, row: a.row }) ? { col: a.end, row: a.row } : at)
  }
  useEffect(() => { selectStep.current = doSelect })
  // 손잡이 끌기: 잡은 쪽 끝을 손가락이 가리키는 칸으로 옮긴다. 반대쪽 끝을 넘어가면 서로 바뀐다.
  const grab = useRef<'start' | 'end' | null>(null)
  const startGrab = (which: 'start' | 'end', e: React.TouchEvent) => { e.stopPropagation(); grab.current = which; setPicked('dragging') }
  const moveGrab = (e: React.TouchEvent) => {
    const term = termRef.current
    const s = sel.current
    const t = e.touches[0]
    if (!term || !s || !grab.current || !t) return
    // 손잡이는 칸 바깥(위·아래)에 달려 있어, 손가락 자리에서 조금 안쪽 칸을 가리키게 한다.
    const h = marks?.h ?? 14
    const at = cellAt(term, t.clientX, t.clientY + (grab.current === 'start' ? h * 0.8 : -h * 0.8))
    if (!at) return
    const other = grab.current === 'start' ? s.end : s.start
    if (grab.current === 'start' ? !before(at, other) : before(at, other)) grab.current = grab.current === 'start' ? 'end' : 'start'
    apply(at, other)
  }
  const endGrab = () => { grab.current = null; setPicked('done'); place() }
  const copyPicked = () => {
    const text = termRef.current?.getSelection() ?? ''
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => { setCopied(false); clear() }, 900)
    }, () => {})
  }
  const selectAll = () => {
    const term = termRef.current
    if (!term) return
    const last = term.buffer.active.length - 1
    apply({ col: 0, row: 0 }, { col: term.cols - 1, row: last })
  }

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
    const stopTouch = touchScroll(screen.current, term, (step, x, y) => selectStep.current(step, x, y))
    // 손잡이는 터미널이 스크롤하거나 다시 그릴 때 따라 움직인다.
    let frame = 0
    const follow = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => placeRef.current()) }
    const followScroll = term.onScroll(follow)
    const followRender = term.onRender(follow)
    // 출력이 쌓여 맨 앞 줄이 밀려나면(지난 출력 한도) 고른 줄 번호도 그만큼 당긴다. 고른 줄이 밀려나면 선택을 푼다.
    // 공개 API가 없어 내부 이벤트를 쓴다(없으면 건너뛴다).
    const trim = (term as any)._core?.buffers?.active?.lines?.onTrim?.((n: number) => {
      const s = sel.current
      if (!s) return
      s.start.row -= n
      s.end.row -= n
      if (s.start.row < 0) selectStep.current('cancel', 0, 0)
    })
    // 전체 화면 프로그램 화면(alternate)으로 바뀌면 고른 것이 뜻을 잃는다.
    const bufferChange = term.buffer.onBufferChange(() => selectStep.current('cancel', 0, 0))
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
      cancelAnimationFrame(frame)
      followScroll.dispose()
      followRender.dispose()
      trim?.dispose?.()
      bufferChange.dispose()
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
    <View style={styles.page} ref={page as never}>
      <ScrollView
        horizontal
        style={styles.screen}
        contentContainerStyle={{ flexGrow: 1 }}
        onLayout={(e) => { area.current = { width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height }; refit.current(); report() }}
      >
        <div ref={screen} style={{ padding: 4, minWidth: '100%', touchAction: 'pan-x', WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }} />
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
      {marks && picked !== 'none' && (
        <>
          {/* 양 끝 손잡이: 시작은 칸 위에 동그라미, 끝은 칸 아래에 동그라미(아이폰 선택 손잡이처럼) */}
          <div onTouchStart={(e) => startGrab('start', e)} onTouchMove={moveGrab} onTouchEnd={endGrab} style={{ ...handleBox, left: marks.start.x - 16, top: marks.start.y - 22 }}>
            <div style={{ ...knob, top: 10 }} /><div style={{ ...stem, top: 18, height: marks.h + 4 }} />
          </div>
          <div onTouchStart={(e) => startGrab('end', e)} onTouchMove={moveGrab} onTouchEnd={endGrab} style={{ ...handleBox, left: marks.end.x - 16, top: marks.end.y - 2, height: marks.h + 24 }}>
            <div style={{ ...stem, top: 0, height: marks.h + 4 }} /><div style={{ ...knob, top: marks.h + 2 }} />
          </div>
        </>
      )}
      {marks && picked === 'done' && (() => {
        // 메뉴는 고른 범위 바로 위, 자리가 없으면 바로 아래, 그래도 없으면 화면 가운데
        const above = marks.start.y - 30 - MENU_H
        const below = marks.end.y + marks.h + 30
        const top = above >= marks.top + 4 ? above : below + MENU_H <= marks.bottom - 4 ? below : (marks.top + marks.bottom - MENU_H) / 2
        const mid = marks.start.y === marks.end.y ? (marks.start.x + marks.end.x) / 2 : marks.width / 2
        const left = Math.max(8, Math.min(marks.width - MENU_W - 8, mid - MENU_W / 2))
        return (
          <View style={[styles.pickMenu, { top, left }]}>
            <Pressable style={styles.pickItem} onPress={copyPicked}><Text style={styles.pickText}>{copied ? '복사했습니다' : '복사'}</Text></Pressable>
            <View style={styles.pickLine} />
            <Pressable style={styles.pickItem} onPress={selectAll}><Text style={styles.pickText}>모두 선택</Text></Pressable>
          </View>
        )
      })()}
      {state === 'live' && (
        <View style={styles.bar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.keys}>
            {KEYS.map(([label, keys]) => (
              <Pressable key={label} style={styles.key} onPress={() => send(keys)}><Text style={styles.keyText}>{label}</Text></Pressable>
            ))}
            <Pressable style={styles.key} onPress={() => picker.current?.click()}><Text style={styles.keyText}>이미지</Text></Pressable>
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

const MENU_W = 168
const MENU_H = 38
const HANDLE = '#e9873f' // 강조색(주황)
const handleBox = { position: 'absolute', width: 32, height: 40, touchAction: 'none', zIndex: 5 } as const
const knob = { position: 'absolute', left: 11, width: 10, height: 10, borderRadius: 5, background: HANDLE } as const
const stem = { position: 'absolute', left: 15, width: 2, background: HANDLE } as const

const makeStyles = (color: Colors) => StyleSheet.create({
  // 아이폰 편집 메뉴처럼 어두운 둥근 막대 [복사 | 모두 선택]
  pickMenu: { position: 'absolute', zIndex: 6, width: MENU_W, height: MENU_H, flexDirection: 'row', alignItems: 'center', borderRadius: 10, backgroundColor: '#2c2825', borderWidth: StyleSheet.hairlineWidth, borderColor: '#4a423b', boxShadow: '0 4px 14px rgba(0,0,0,0.35)' } as object,
  pickItem: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center' },
  pickText: { fontSize: 14, color: '#f4eee6' },
  pickLine: { width: StyleSheet.hairlineWidth, height: 20, backgroundColor: '#5a5048' },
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
