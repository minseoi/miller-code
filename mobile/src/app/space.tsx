// 한 작업 공간: 세션, 파일, 변경, 그래프를 아래 탭 막대로 오간다.
// 세션은 데스크톱처럼 열린 에픽별로 묶고, 에픽이 없는 세션은 늘 보이는 '에픽 없음' 아래에 둔다.
import { Stack, router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Files } from '../components/files'
import { Changes, Graph } from '../components/git'
import { Loading } from '../components/loading'
import { Dot, ListRow, ListSection, MoreIcon, Pill, PlusIcon, StatusLabel, useReducedMotion } from '../components/list'
import { Menu, type MenuItem, Modal, Prompt, type PromptRequest } from '../components/sheet'
import { Markdown } from '../components/markdown'
import { useVisibleArea } from '../components/keyboard'
import { type Tab, TabBar } from '../components/tab-bar'
import { ChangesIcon, FilesIcon, GraphIcon, SessionsIcon } from '../components/tab-icons'
import { type Epic, type Runners, type Session, type State, call, hostLabel, useConnected, useConnection, useRemote, refreshHosts } from '../remote'
import { PullRefresh } from '../components/pull-refresh'
import { type Colors, font, radius, size, useColors, useStyles } from '../theme'
import { spaceName, useUpOptions } from '../components/up'

type View_ = 'sessions' | 'files' | 'changes' | 'graph'
const VIEWS: Tab<View_>[] = [
  { value: 'sessions', label: '세션', icon: SessionsIcon },
  { value: 'files', label: '파일', icon: FilesIcon },
  { value: 'changes', label: '변경', icon: ChangesIcon },
  { value: 'graph', label: '그래프', icon: GraphIcon },
]

export default function Space() {
  const styles = useStyles(makeStyles)
  const { host, path, name, view = 'sessions' } = useLocalSearchParams<{ host: string; path: string; name?: string; view?: View_ }>()
  const up = useUpOptions('/')
  return (
    <>
      <Stack.Screen options={{ title: name ?? '', headerTitle: () => <SpaceTitle host={host} name={name ?? spaceName(path)} />, ...up }} />
      <View style={styles.body}>
        {view === 'files' ? <Files host={host} space={path} />
          : view === 'changes' ? <Changes host={host} space={path} />
            : view === 'graph' ? <Graph host={host} space={path} />
              : <Sessions host={host} space={path} />}
      </View>
      <TabBar tabs={VIEWS} value={view} onChange={(value) => router.setParams({ view: value })} />
    </>
  )
}

// 머리 가운데: 작업 공간 이름, 그 아래 어느 컴퓨터인지(연결되면 초록 점).
function SpaceTitle({ host, name }: { host: string; name: string }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const { connected, name: pc } = useConnection(host)
  return (
    <View style={styles.headTitle}>
      <Text style={styles.headName} numberOfLines={1}>{name}</Text>
      <View style={styles.headSub}>
        <Dot color={connected ? color.done : color.muted} size={6} />
        {/* 끊기면 여기서만 알린다(화면 안에 따로 띄우지 않는다) */}
        <Text style={styles.headSubText} numberOfLines={1}>{pc || hostLabel(host)}{connected ? '' : ' · 다시 연결하는 중…'}</Text>
      </View>
    </View>
  )
}

function Sessions({ host, space }: { host: string; space: string }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const connected = useConnected(host)
  const { data, error, reload } = useRemote<State>(host, 'sessions:list', space)
  const { data: runners, reload: reloadRunners } = useRemote<Runners>(host, 'runners:list', space) // 세션을 대신 돌릴 다른 컴퓨터
  const linked = runners?.runners.filter((r) => r.dir) ?? []
  const latest = useRef(data)
  useEffect(() => { latest.current = data }, [data])
  const [showClosed, setShowClosed] = useState(false)
  const [menu, setMenu] = useState<{ title?: string; items: MenuItem[] } | null>(null)
  const [doc, setDoc] = useState<Epic | null>(null) // 띄운 에픽 안내 문서
  const [prompt, setPrompt] = useState<PromptRequest | null>(null)
  const [failure, setFailure] = useState('')
  // 닫기를 누른 세션은 호스트가 터미널을 끝낼 때까지(길면 몇 초) 기다리지 않고 바로 목록에서 뺀다. 실패하면 되돌린다.
  // 닫기가 끝난 뒤에는 그때 들고 있던 목록(after)이 새로 바뀔 때까지만 숨긴다. 그다음은 호스트 목록을 그대로 따른다.
  const [closing, setClosing] = useState<{ id: string; after?: State | null }[]>([])
  const hidden = (id: string) => closing.some((c) => c.id === id && (c.after === undefined || c.after === data))

  const allEpics = data?.epics ?? []
  const epics = allEpics.filter((e) => showClosed || !e.closed)
  const known = new Set(allEpics.map((e) => e.id))
  const sessions = (data?.sessions ?? []).filter((s) => !hidden(s.id))
  const sections = [...epics, { id: '', title: '에픽 없음' } as Epic]
    .map((epic) => ({ epic, data: sessions.filter((s) => (s.epic && known.has(s.epic) ? s.epic : '') === epic.id) }))

  // 실패하면 화면 위에 알린다. 이름 입력 창에서는 창 안에 보이도록 오류를 그대로 던진다.
  const run = async (method: string, ...params: unknown[]) => {
    setFailure('')
    try {
      await call(host, method, ...params)
    } catch (err) {
      setFailure((err as Error).message)
    }
    reload()
  }
  const closeSession = async (id: string) => {
    setFailure('')
    setClosing((list) => [...list.filter((c) => c.id !== id), { id }])
    try {
      await call(host, 'sessions:close', space, id)
      setClosing((list) => list.map((c) => (c.id === id ? { id, after: latest.current } : c)))
    } catch (err) {
      setFailure((err as Error).message)
      setClosing((list) => list.filter((c) => c.id !== id))
    }
    reload()
  }
  const ask = (title: string, value: string, action: string, submit: (v: string) => Promise<unknown>) =>
    setPrompt({ title, value, action, submit: async (v) => { await submit(v); reload() } })
  const confirm = (title: string, label: string, onPress: () => unknown) => setMenu({ title, items: [{ label, danger: true, onPress }] })
  // 새 세션은 Claude가 첫 메시지를 받아야 목록에 생긴다. 그래서 세션 화면의 터미널 탭으로 바로 들어가 첫 메시지를 쓰게 한다.
  // 연결된 다른 컴퓨터가 있으면 어디서 돌릴지 먼저 묻는다.
  const newSession = (epic = '') => {
    if (!linked.length) return startSession(epic)
    setMenu({
      title: '어디서 실행할까요?',
      items: [
        { label: `${runners!.self} (기본)`, onPress: () => startSession(epic) },
        ...linked.map((r) => ({ label: r.status === 'connected' ? r.name : `${r.name} · 연결 안 됨`, onPress: () => startSession(epic, r.host) })),
        { label: '실행 위치 설정…', onPress: runnerSettings },
      ],
    })
  }

  // ── 실행 위치 설정 ── 이 작업 공간의 세션을 돌릴 다른 컴퓨터를 더하고, 그 컴퓨터의 어느 작업 공간에서 돌릴지 고른다.
  const runRunner = async (method: string, ...params: unknown[]) => { await run(method, space, ...params); reloadRunners() }
  const runnerSettings = () => setMenu({
    title: '세션을 돌릴 다른 컴퓨터', // 카드와 기록은 이 작업 공간의 컴퓨터에 남는다
    items: [
      ...(runners?.runners ?? []).map((r) => ({
        label: `${r.name} · ${r.dir ? baseName(r.dir) : '연결 안 함'}${r.status === 'connected' ? '' : ' (꺼짐)'}`,
        onPress: () => runnerMenu(r),
      })),
      { label: '＋ 컴퓨터 더하기', onPress: addRunner },
    ],
  })
  const runnerMenu = async (r: Runners['runners'][number]) => {
    setFailure('')
    let spaces: { path: string; name: string }[] = []
    try {
      spaces = await call(host, 'runners:spaces', space, r.host)
    } catch (err) {
      setFailure(`${r.name}의 작업 공간을 읽지 못했습니다: ${(err as Error).message}`)
    }
    setMenu({
      title: spaces.length ? `${r.name}의 어느 작업 공간에서 돌릴까요?` : `${r.name}에서 공유한 작업 공간이 없거나 연결되어 있지 않습니다`,
      items: [
        ...spaces.map((sp) => ({ label: `${sp.path === r.dir ? '✓ ' : ''}${sp.name}`, onPress: () => runRunner('runners:link', r.host, sp.path) })),
        { label: '연결 끊기', hidden: !r.dir, onPress: () => runRunner('runners:link', r.host, null) },
        { label: '컴퓨터 빼기', danger: true, onPress: () => confirm(`${r.name}을(를) 실행 위치에서 뺄까요? 보관한 카드는 남습니다.`, '빼기', () => runRunner('runners:remove', r.host)) },
      ],
    })
  }
  // 주소(Tailscale 기기 이름)나 그 컴퓨터가 만든 연결 코드, 그다음 부를 이름
  const addRunner = () => setPrompt({
    title: '더할 컴퓨터의 Tailscale 이름이나 연결 코드',
    placeholder: '예: desktop 또는 연결 코드',
    action: '다음',
    submit: async (target) => {
      if (!target.trim()) throw new Error('주소나 연결 코드를 넣어 주세요')
      // 이 창이 닫힌 뒤에 이름 창을 띄운다
      setTimeout(() => setPrompt({
        title: '이 컴퓨터를 부를 이름',
        value: '데스크톱',
        action: '더하기',
        submit: async (name) => {
          const added = await call<string>(host, 'runners:add', space, target.trim(), name)
          reloadRunners()
          const r = { host: added, name, dir: null, status: 'connecting' as const }
          setTimeout(() => runnerMenu(r), 300) // 바로 어느 작업 공간에서 돌릴지 고르게 한다
        },
      }), 50)
    },
  })
  const startSession = async (epic: string, runner?: string) => {
    setFailure('')
    try {
      const terminal = await call<number>(host, 'sessions:new', space, epic, ...(runner ? [runner] : []))
      router.push({ pathname: '/[session]', params: { session: 'new', mode: 'terminal', host, space, terminal: String(terminal), title: '새 Claude 세션' } })
    } catch (err) {
      setFailure((err as Error).message)
    }
    reload()
  }

  const epicMenu = (epic: Epic) => setMenu({
    title: epic.title,
    items: [
      { label: '안내 문서 보기', onPress: () => setDoc(epic) },
      { label: '이 에픽에서 새 Claude 세션', onPress: () => newSession(epic.id), hidden: !!epic.closed },
      { label: '이름 변경', onPress: () => ask('에픽 이름', epic.title, '변경', (title) => call(host, 'epics:rename', space, epic.id, title)) },
      { label: epic.closed ? '다시 열기' : '에픽 닫기', onPress: () => run('epics:close', space, epic.id, !epic.closed) },
      { label: '삭제', danger: true, onPress: () => confirm(`‘${epic.title}’ 에픽을 삭제할까요? 세션은 에픽 없음으로 옮겨집니다.`, '삭제', () => run('epics:remove', space, epic.id)) },
    ],
  })
  const sessionMenu = (session: Session) => setMenu({
    title: session.title,
    items: [
      { label: '이름 변경', onPress: () => ask('세션 이름', session.title, '변경', (title) => call(host, 'sessions:rename-session', space, session.id, title)) },
      { label: '에픽 변경', onPress: () => setMenu({
        title: '에픽 변경',
        items: [...allEpics.filter((e) => !e.closed || e.id === session.epic), { id: '', title: '에픽 없음' }].map((epic) => ({
          label: `${(session.epic ?? '') === epic.id ? '✓ ' : ''}${epic.title}`,
          onPress: () => run('epics:assign', space, session.id, epic.id || null),
        })),
      }) },
      { label: '닫기', danger: true, onPress: () => confirm(`‘${session.title}’ 탭을 닫을까요? 실행 중인 작업이 종료됩니다.`, '닫기', () => closeSession(session.id)) },
    ],
  })

  if (!data) return <Loading host={host} label="작업 공간 여는 중" error={error} />
  return (
    <>
      {/* 끊긴 동안의 오류(연결이 끊겼습니다)는 제목 아래 상태와 같은 말이라 보이지 않는다. 요청 실패만 한 줄로 */}
      {connected && !!(failure || error) && <Text style={styles.notice} numberOfLines={2}>{failure || error}</Text>}
      <PullRefresh onRefresh={() => refreshHosts([host])} contentContainerStyle={styles.list}>
        <View style={styles.actions}>
          {/* 주 동작은 새 세션 하나. 가끔 쓰는 것(실행 위치, 닫힌 에픽)은 ⋯ 메뉴에 둔다 */}
          <Pill primary label="＋ 세션" onPress={() => newSession()} />
          <Pill label="＋ 에픽" onPress={() => ask('새 에픽 이름', '', '추가', (title) => call(host, 'epics:add', space, title))} />
          {(!!runners || allEpics.some((e) => e.closed)) && <Pill label="⋯" accessibilityLabel="작업 공간 메뉴" onPress={() => setMenu({
            title: spaceName(space),
            items: [
              ...(runners ? [{ label: '실행 위치 설정…', onPress: runnerSettings }] : []),
              ...(allEpics.some((e) => e.closed) ? [{ label: showClosed ? '닫힌 에픽 숨기기' : '닫힌 에픽 보기', onPress: () => setShowClosed(!showClosed) }] : []),
            ],
          })} />}
        </View>
        {sections.map(({ epic, data: own }) => (
          <ListSection
            separate
            key={epic.id}
            // 에픽 이름을 누르면 안내 문서를 띄운다
            title={<Text style={epic.closed && styles.closed} onPress={epic.id ? () => setDoc(epic) : undefined} accessibilityRole={epic.id ? 'button' : undefined}>{epic.title} <Text style={styles.count}>{own.length}</Text>{epic.closed ? ' · 닫힘' : ''}</Text>}
            right={
              <Pressable style={styles.epicAction} onPress={epic.id ? () => epicMenu(epic) : () => newSession()} hitSlop={8} accessibilityRole="button" accessibilityLabel={epic.id ? `${epic.title} 메뉴` : '새 세션'}>
                {epic.id ? <MoreIcon color={color.muted} /> : <PlusIcon color={color.muted} size={18} />}
              </Pressable>
            }
          >
            {own.map((item) => <SessionRow key={item.id} session={item} host={host} space={space} onMenu={() => sessionMenu(item)} />)}
            {!own.length && <ListRow title="세션 없음" dim chevron={false} />}
          </ListSection>
        ))}
      </PullRefresh>
      <Menu title={menu?.title} items={menu?.items ?? null} onClose={() => setMenu(null)} />
      <Prompt request={prompt} onClose={() => setPrompt(null)} />
      <Modal visible={!!doc} transparent animationType="fade" onRequestClose={() => setDoc(null)}>
        {doc && <EpicDoc host={host} space={space} epic={doc} onClose={() => setDoc(null)} />}
      </Modal>
    </>
  )
}

// 에픽 안내 문서: 이 에픽의 세션들이 함께 아는 것. Claude가 일하면서 고쳐 쓴다. 여기서는 읽기만 한다.
function EpicDoc({ host, space, epic, onClose }: { host: string; space: string; epic: Epic; onClose: () => void }) {
  const styles = useStyles(makeStyles)
  const area = useVisibleArea()
  const { data, error } = useRemote<string>(host, 'epics:read', space, epic.id)
  return (
    <Pressable style={[styles.docBackdrop, { paddingTop: 16 + area.top, paddingBottom: 16 + area.bottom }]} onPress={onClose}>
      <Pressable style={styles.docSheet} onPress={() => {}}>
        <View style={styles.docHead}>
          <View style={{ flex: 1 }}>
            <Text style={styles.docKind}>에픽 안내 문서</Text>
            <Text style={styles.docTitle} numberOfLines={2}>{epic.title}</Text>
          </View>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="닫기" style={({ pressed }) => [styles.docClose, pressed && { opacity: 0.6 }]}>
            <Text style={styles.docCloseText}>닫기</Text>
          </Pressable>
        </View>
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={styles.docBody}>
          {data == null
            ? <Loading host={host} label="문서 불러오는 중" error={error} inline />
            : data.trim()
              ? <Markdown text={data} />
              : <Text style={styles.docEmpty}>아직 비어 있습니다. 이 에픽에서 일하는 Claude가 알게 된 목표, 구조, 함정을 여기에 채워 갑니다.</Text>}
        </ScrollView>
      </Pressable>
    </Pressable>
  )
}

const baseName = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir

// 작업 중 표시: 도는 원호와 '작업 중 N'. 기기의 '동작 줄이기'가 켜져 있으면 멈춘 점.
function Working({ count }: { count?: number }) {
  const color = useColors()
  const styles = useStyles(makeStyles)
  const still = useReducedMotion()
  const [turn] = useState(() => new Animated.Value(0))
  useEffect(() => {
    if (still) return
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }))
    loop.start()
    return () => loop.stop()
  }, [still, turn])
  return (
    <View style={styles.working}>
      {still ? <View style={[styles.workingDot, { backgroundColor: color.accentText }]} /> : (
        <Animated.View style={[styles.spinner, { borderColor: color.accentSoft, borderTopColor: color.accentText, transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }]} />
      )}
      <Text style={[styles.metaText, { color: color.accentText }]}>작업 중{count ? ` ${count}` : ''}</Text>
    </View>
  )
}

// 세션 줄: 제목, 그 아래 줄에 실행 위치·작업 중 개수와 결정·완료 라벨, 오른쪽에 메뉴(⋯). 길게 눌러도 메뉴가 열린다.
function SessionRow({ session, host, space, onMenu }: { session: Session; host: string; space: string; onMenu: () => void }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const meta = [session.runner && `${session.runner}${session.offline ? ' · 꺼짐' : ''}에서 실행`].filter(Boolean) as string[]
  const labels = session.decisions > 0 || session.unread > 0
  return (
    // Link(<a>)로 감싸면 ⋯ 버튼을 눌러도 click이 링크까지 올라가 보드로 넘어간다. 그래서 줄 자체의 onPress로 연다.
    <ListRow
      onPress={() => router.push({ pathname: '/[session]', params: { session: session.id, title: session.title, host, space } })}
      title={session.title}
      // 라벨은 제목 아래 줄에 둔다. 오른쪽에 두면 제목 칸이 좁아져 단어 가운데서 줄이 바뀌었다.
      subtitle={meta.length || labels || session.working > 0 ? (
        <View style={styles.meta}>
          {session.working > 0 && <Working count={session.working} />}
          {!!meta.length && <Text style={styles.metaText} numberOfLines={1}>{meta.join(' · ')}</Text>}
          {session.decisions > 0 && <StatusLabel kind="decision">결정 {session.decisions}</StatusLabel>}
          {session.unread > 0 && <StatusLabel kind="done">완료 {session.unread}</StatusLabel>}
        </View>
      ) : undefined}
      onLongPress={onMenu}
      chevron={false}
      right={
        <>
          <Pressable style={styles.more} onPress={onMenu} hitSlop={8} accessibilityRole="button" accessibilityLabel="세션 메뉴"><MoreIcon color={color.muted} /></Pressable>
        </>
      }
    />
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  body: { flex: 1 },
  list: { paddingTop: 12, paddingBottom: 32 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, marginBottom: 16 },
  notice: { paddingHorizontal: 16, paddingVertical: 6, fontSize: 13, color: color.error, textAlign: 'center' },
  closed: { opacity: 0.6 },
  count: { fontWeight: '400' },
  epicAction: { width: size.md, height: size.md, alignItems: 'center', justifyContent: 'center' },
  docBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, backgroundColor: 'rgba(0,0,0,0.45)' },
  docSheet: { width: '100%', maxWidth: 560, maxHeight: '100%', borderRadius: radius.xl, backgroundColor: color.bar, overflow: 'hidden' },
  docHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  docKind: { fontSize: font.caption, fontWeight: '600', color: color.muted },
  docTitle: { marginTop: 2, fontSize: font.heading, fontWeight: '600', color: color.text },
  docClose: { paddingVertical: 4 },
  docCloseText: { fontSize: font.body, color: color.accentText },
  docBody: { paddingHorizontal: 16, paddingVertical: 16 },
  docEmpty: { fontSize: font.body, lineHeight: 24, color: color.muted },
  working: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  spinner: { width: 11, height: 11, borderRadius: 6, borderWidth: 1.5 },
  workingDot: { width: 7, height: 7, borderRadius: 4 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 4 },
  metaText: { fontSize: font.meta, color: color.muted },
  more: { width: 32, height: 32, marginRight: -8, alignItems: 'center', justifyContent: 'center' },
  headTitle: { alignItems: 'center', maxWidth: 240 },
  headName: { fontSize: font.heading, fontWeight: '600', color: color.text },
  headSub: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  headSubText: { fontSize: font.caption, color: color.muted },
})
