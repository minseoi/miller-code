// 세션 화면: 작업보드와 터미널을 아래 탭 막대로 오간다. 보드는 상태별로 카드를 세로로 늘어놓는다.
import { Link, Stack, router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import { Dot, ListRow, ListSection, Toggle } from '../../components/list'
import { Loading } from '../../components/loading'
import { Prompt, type PromptRequest } from '../../components/sheet'
import { type Tab, TabBar } from '../../components/tab-bar'
import { BoardIcon, TerminalIcon } from '../../components/tab-icons'
import { TerminalPane } from '../../components/terminal-pane'
import { type Card, STATUSES, type State, call, cardMatches, cardNumber, useRemote, refreshHosts } from '../../remote'
import { PullRefresh } from '../../components/pull-refresh'
import { type Colors, font, radius, size, useStyles } from '../../theme'
import { spaceName, useUpOptions } from '../../components/up'

type Mode = 'board' | 'terminal'
const MODES: Tab<Mode>[] = [
  { value: 'board', label: '보드', icon: BoardIcon },
  { value: 'terminal', label: '터미널', icon: TerminalIcon },
]

export default function SessionScreen() {
  const styles = useStyles(makeStyles)
  const { session, title, mode, host, space, terminal: started } = useLocalSearchParams<{ session: string; title?: string; mode?: string; host: string; space: string; terminal?: string }>()
  const up = useUpOptions({ pathname: '/space', params: { host, path: space, name: spaceName(space) } })
  const terminal = mode === 'terminal'
  // 방금 만든 세션은 터미널 번호(terminal)로 열고, 세션 ID는 'new'로 둔다.
  // Claude가 첫 메시지를 받아 세션 ID가 생기면 주소를 그 ID로 바꿔 보드도 보이게 한다.
  const pending = session === 'new'
  // 세션을 열면 보드와 함께 터미널도 숨긴 채로 붙여 둔다. 둘 다 준비될 때까지 로딩 화면을 보이고,
  // 그 뒤로는 숨기기만 해서 오갈 때 다시 붙거나 다시 받지 않는다. 터미널이 오래 걸리면(3초) 보드부터 보인다.
  const [terminalReady, setTerminalReady] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setTerminalReady(true), 3000)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    if (!pending || started === undefined) return
    const check = () => call<State>(host, 'sessions:list', space).then((s) => {
      const id = s.tabs[started]?.session
      if (id) router.setParams({ session: id })
    }, () => {})
    const timer = setInterval(check, 2000)
    return () => clearInterval(timer)
  }, [pending, started, host, space])
  return (
    <>
      <Stack.Screen options={{ title: title ?? '세션', ...up }} />
      <View style={styles.body}>
        <View style={[styles.pane, terminal && styles.hidden]}>
          {pending ? <Text style={[styles.muted, { padding: 24, textAlign: 'center' }]}>터미널에서 첫 메시지를 보내면 보드가 생깁니다.</Text>
            : <Board host={host} space={space} session={session} />}
        </View>
        {/* 숨긴 터미널도 크기를 잴 수 있게 display:none 대신 투명하게 겹쳐 둔다. */}
        <View style={[styles.pane, !terminal && styles.behind]} pointerEvents={terminal ? 'auto' : 'none'} aria-hidden={!terminal}>
          {/* 번호로 연 터미널은 세션 ID가 생겨도 다시 붙지 않도록 번호로만 계속 본다. */}
          {started !== undefined
            ? <TerminalPane host={host} space={space} terminal={Number(started)} active={terminal} onReady={() => setTerminalReady(true)} />
            : <TerminalPane host={host} space={space} session={session} active={terminal} onReady={() => setTerminalReady(true)} />}
        </View>
        {!terminalReady && <View style={styles.cover}><Loading host={host} label="세션 여는 중" /></View>}
      </View>
      <TabBar tabs={MODES} value={terminal ? 'terminal' : 'board'} onChange={(value) => router.setParams({ mode: value })} />
    </>
  )
}

// 읽은 카드 숨기기는 세션을 오가도 이어진다.
let hideReadDefault = false

function Board({ host, space, session }: { host: string; space: string; session: string }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { data, error, reload } = useRemote<Card[]>(host, 'board:load', space, session)
  const [query, setQuery] = useState('')
  const [prompt, setPrompt] = useState<PromptRequest | null>(null)
  const q = query.trim().toLowerCase()
  const [hideRead, setHideRead] = useState(hideReadDefault)
  const toggleHideRead = () => setHideRead((on) => (hideReadDefault = !on))
  const unread = (data ?? []).filter((c) => c.status === 'done' && !c.read).length
  // 작업 추가: 터미널에 메시지로 보낸다. 훅이 카드를 만들고, Claude가 바쁘면 대기로 들어간다.
  const addTask = () => setPrompt({ title: '작업 추가', action: '추가', multiline: true, placeholder: '할 작업을 적어 주세요', submit: (text) => call(host, 'board:add-task', space, session, text) })
  const sections = STATUSES.map(([status, label]) => ({ status, label, data: (data ?? []).filter((c) => c.status === status && !(hideRead && c.status === 'done' && c.read) && cardMatches(c, q)).reverse() }))

  if (!data) return <Loading host={host} label="세션 여는 중" error={error} />
  return (
    <>
      <PullRefresh onRefresh={() => refreshHosts([host])} contentContainerStyle={styles.list}>
        <View style={styles.tools}>
          <View style={styles.searchBox}>
            <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder="카드 검색" placeholderTextColor={color.muted} autoCorrect={false} autoCapitalize="none" />
            {/* 글자가 있을 때만 오른쪽에 지우기 버튼(아이폰 검색창처럼 회색 원 안의 ×) */}
            {!!query && (
              <Pressable style={styles.clear} onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="검색어 지우기">
                <Svg width={17} height={17} viewBox="0 0 17 17">
                  <Circle cx={8.5} cy={8.5} r={8.5} fill={color.muted} />
                  <Path d="M5.8 5.8l5.4 5.4M11.2 5.8l-5.4 5.4" stroke={color.bar} strokeWidth={1.6} strokeLinecap="round" />
                </Svg>
              </Pressable>
            )}
          </View>
          <Pressable style={styles.add} onPress={addTask} accessibilityRole="button"><Text style={styles.addText}>＋ 작업</Text></Pressable>
        </View>
        {!!error && <Text style={[styles.muted, { paddingHorizontal: 16, marginBottom: 12 }]}>{error}</Text>}
        {sections.map((section) => (
          <ListSection
            separate
            key={section.status}
            title={<>{section.label} <Text style={styles.count}>{section.data.length}</Text></>}
            titleColor={section.status === 'needs_decision' ? color.accentText : undefined}
            right={section.status === 'done' && (
              <>
                <Pressable style={({ pressed }) => [styles.chip, styles.chipButton, pressed && { opacity: 0.6 }]} disabled={!unread} accessibilityRole="button" onPress={() => call(host, 'board:read-all', space, session).then(reload, () => {})}>
                  <Text style={[styles.chipText, styles.chipButtonText, !unread && { color: color.gutter }]}>모두 읽음</Text>
                </Pressable>
                <Pressable style={[styles.chip, styles.chipToggle]} onPress={toggleHideRead} accessibilityRole="switch" accessibilityState={{ checked: hideRead }}>
                  <Text style={styles.chipText}>읽은 카드 숨기기</Text>
                  <Toggle value={hideRead} small />
                </Pressable>
              </>
            )}
          >
            {section.data.map((item) => <CardRow key={item.id} host={host} space={space} session={session} card={item} />)}
            {!section.data.length && <ListRow title="없음" dim chevron={false} />}
          </ListSection>
        ))}
      </PullRefresh>
      <Prompt request={prompt} onClose={() => setPrompt(null)} />
    </>
  )
}

// 카드 줄: 번호와 제목, 부제는 결정할 것이나 작업 계획 첫 줄. 안 읽은 완료 카드에는 초록 점.
function CardRow({ host, space, session, card }: { host: string; space: string; session: string; card: Card }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const note = card.status === 'needs_decision' ? card.question : card.status === 'working' ? card.plan?.split('\n')[0] : ''
  const unread = card.status === 'done' && !card.read
  return (
    <Link href={{ pathname: '/[session]/[card]', params: { host, space, session, card: card.id } }} asChild>
      <ListRow
        title={<><Text style={styles.number}>{cardNumber(card)} </Text>{card.title}</>}
        subtitle={note || undefined}
        subtitleLines={3}
        right={unread && <View accessibilityLabel="안 읽음"><Dot color={color.done} size={9} /></View>}
      />
    </Link>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { paddingTop: 12, paddingBottom: 32 },
  tools: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 18 },
  add: { height: size.lg, justifyContent: 'center', paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: color.accent },
  addText: { fontSize: font.body, fontWeight: '600', color: color.onAccent },
  body: { flex: 1 },
  pane: { flex: 1 },
  hidden: { display: 'none' },
  behind: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0, zIndex: -1 },
  cover: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: color.grouped },
  searchBox: { flex: 1, justifyContent: 'center' },
  search: { height: size.lg, paddingLeft: 16, paddingRight: 40, fontSize: font.body, color: color.text, backgroundColor: color.fill, borderRadius: radius.md },
  clear: { position: 'absolute', right: 12, width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.full },
  chipToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 0 },
  chipText: { fontSize: font.meta, fontWeight: '400', color: color.muted },
  chipButton: { height: size.md, justifyContent: 'center', backgroundColor: color.fill, paddingHorizontal: 12, paddingVertical: 0 }, // 누르는 것임이 보이게 알약 바탕
  chipButtonText: { color: color.text },
  count: { fontWeight: '400' },
  number: { fontSize: font.body, color: color.muted },
  muted: { fontSize: 13, color: color.muted },
})
