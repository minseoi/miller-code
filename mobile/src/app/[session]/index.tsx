// 세션 화면: 작업보드와 터미널을 아래 탭 막대로 오간다. 보드는 상태별로 카드를 세로로 늘어놓는다.
import { Link, Stack, router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, SectionList, StyleSheet, Text, TextInput, View } from 'react-native'
import { Loading } from '../../components/loading'
import { Prompt, type PromptRequest } from '../../components/sheet'
import { type Tab, TabBar } from '../../components/tab-bar'
import { BoardIcon, TerminalIcon } from '../../components/tab-icons'
import { TerminalPane } from '../../components/terminal-pane'
import { type Card, STATUSES, type State, call, cardMatches, cardNumber, useRemote } from '../../remote'
import { type Colors, useStyles } from '../../theme'

type Mode = 'board' | 'terminal'
const MODES: Tab<Mode>[] = [
  { value: 'board', label: '보드', icon: BoardIcon },
  { value: 'terminal', label: '터미널', icon: TerminalIcon },
]

export default function SessionScreen() {
  const styles = useStyles(makeStyles)
  const { session, title, mode, host, space, terminal: started } = useLocalSearchParams<{ session: string; title?: string; mode?: string; host: string; space: string; terminal?: string }>()
  const terminal = mode === 'terminal'
  // 방금 만든 세션은 터미널 번호(terminal)로 열고, 세션 ID는 'new'로 둔다.
  // Claude가 첫 메시지를 받아 세션 ID가 생기면 주소를 그 ID로 바꿔 보드도 보이게 한다.
  const pending = session === 'new'
  // 보드와 터미널은 한 번 열면 계속 붙여 두고 숨기기만 한다. 오갈 때마다 다시 붙고 다시 받지 않게.
  const [terminalOpened, setTerminalOpened] = useState(terminal)
  if (terminal && !terminalOpened) setTerminalOpened(true)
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
      <Stack.Screen options={{ title: title ?? '세션' }} />
      <View style={styles.body}>
        <View style={[styles.pane, terminal && styles.hidden]}>
          {pending ? <Text style={[styles.muted, { padding: 24, textAlign: 'center' }]}>터미널에서 첫 메시지를 보내면 보드가 생깁니다.</Text>
            : <Board host={host} space={space} session={session} />}
        </View>
        {terminalOpened && (
          <View style={[styles.pane, !terminal && styles.hidden]}>
            {/* 번호로 연 터미널은 세션 ID가 생겨도 다시 붙지 않도록 번호로만 계속 본다. */}
            {started !== undefined ? <TerminalPane host={host} space={space} terminal={Number(started)} /> : <TerminalPane host={host} space={space} session={session} />}
          </View>
        )}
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
      <SectionList
        sections={sections}
        keyExtractor={(c) => c.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <>
            <View style={styles.tools}>
              <TextInput style={[styles.search, { flex: 1, marginBottom: 0 }]} value={query} onChangeText={setQuery} placeholder="카드 검색" placeholderTextColor={color.muted} autoCorrect={false} autoCapitalize="none" />
              <Pressable style={styles.add} onPress={addTask} accessibilityRole="button"><Text style={styles.addText}>＋ 작업</Text></Pressable>
            </View>
            {!!error && <Text style={styles.muted}>{error}</Text>}
          </>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.headingRow}>
            <Text style={[styles.heading, { flex: 1 }, section.status === 'needs_decision' && { color: color.accentText }]}>
              {section.label} <Text style={styles.count}>{section.data.length}</Text>
            </Text>
            {section.status === 'done' && (
              <>
                <Pressable style={[styles.chip, hideRead && styles.chipOn]} onPress={toggleHideRead} accessibilityRole="switch" accessibilityState={{ checked: hideRead }}>
                  <Text style={styles.chipText}>읽은 카드 숨기기</Text>
                </Pressable>
                <Pressable style={[styles.chip, !unread && { opacity: 0.4 }]} disabled={!unread} onPress={() => call(host, 'board:read-all', space, session).then(reload, () => {})}>
                  <Text style={styles.chipText}>모두 읽음</Text>
                </Pressable>
              </>
            )}
          </View>
        )}
        renderItem={({ item }) => <CardRow host={host} space={space} session={session} card={item} />}
      />
      <Prompt request={prompt} onClose={() => setPrompt(null)} />
    </>
  )
}

function CardRow({ host, space, session, card }: { host: string; space: string; session: string; card: Card }) {
  const styles = useStyles(makeStyles)
  const note = card.status === 'needs_decision' ? card.question : card.status === 'working' ? card.plan?.split('\n')[0] : ''
  return (
    <Link href={{ pathname: '/[session]/[card]', params: { host, space, session, card: card.id } }} asChild>
      <Pressable style={StyleSheet.flatten([styles.card, card.status === 'done' && !card.read && styles.unread])}>
        <Text style={styles.title}>
          <Text style={styles.muted}>{cardNumber(card)} </Text>
          {card.title}
        </Text>
        {!!note && <Text style={styles.muted} numberOfLines={3}>{note}</Text>}
      </Pressable>
    </Link>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 12, gap: 6 },
  tools: { flexDirection: 'row', gap: 8, marginBottom: 4 },
  add: { height: 38, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, backgroundColor: color.accent },
  addText: { fontSize: 15, fontWeight: '600', color: color.onAccent },
  body: { flex: 1, backgroundColor: color.bar },
  pane: { flex: 1 },
  hidden: { display: 'none' },
  search: { height: 38, marginBottom: 4, paddingHorizontal: 10, fontSize: 15, color: color.text, backgroundColor: color.card, borderWidth: 1, borderColor: color.line, borderRadius: 8 },
  heading: { marginTop: 14, marginBottom: 2, fontSize: 14, fontWeight: '600', color: color.text },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  chipOn: { backgroundColor: color.raised },
  chipText: { fontSize: 12, color: color.muted },
  count: { fontWeight: '400', color: color.muted },
  card: { padding: 14, gap: 4, borderRadius: 14, backgroundColor: color.card, boxShadow: '0 1px 2px rgba(60, 40, 20, 0.08)' },
  unread: { borderWidth: 1, borderColor: color.doneLine, backgroundColor: color.doneSoft },
  title: { fontSize: 15, color: color.text },
  muted: { fontSize: 13, color: color.muted },
})
