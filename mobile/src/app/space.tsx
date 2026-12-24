// 한 작업 공간: 세션, 터미널, 파일, 변경, 그래프를 위쪽 탭으로 오간다.
// 세션은 데스크톱처럼 열린 에픽별로 묶고, 에픽이 없는 세션은 늘 보이는 '에픽 없음' 아래에 둔다.
import { Link, Stack, router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native'
import { Files } from '../components/files'
import { Changes, Graph } from '../components/git'
import { Terminals } from '../components/terminals'
import { Menu, type MenuItem, Prompt, type PromptRequest } from '../components/sheet'
import { type Epic, type Session, type State, call, useConnected, useRemote } from '../remote'
import { type Colors, useStyles } from '../theme'

const VIEWS = [['sessions', '세션'], ['terminals', '터미널'], ['files', '파일'], ['changes', '변경'], ['graph', '그래프']] as const
type View_ = (typeof VIEWS)[number][0]

export default function Space() {
  const styles = useStyles(makeStyles)
  const { host, path, name, view = 'sessions' } = useLocalSearchParams<{ host: string; path: string; name?: string; view?: View_ }>()
  return (
    <>
      <Stack.Screen options={{ title: name ?? '' }} />
      <View style={styles.modes} accessibilityRole="tablist">
        {VIEWS.map(([value, label]) => {
          const on = value === view
          return (
            <Pressable key={value} style={[styles.mode, on && styles.modeOn]} onPress={() => router.setParams({ view: value })} accessibilityRole="tab" accessibilityState={{ selected: on }}>
              <Text style={[styles.modeText, on && styles.modeTextOn]}>{label}</Text>
            </Pressable>
          )
        })}
      </View>
      {view === 'files' ? <Files host={host} space={path} />
        : view === 'changes' ? <Changes host={host} space={path} />
          : view === 'graph' ? <Graph host={host} space={path} />
            : view === 'terminals' ? <Terminals host={host} space={path} />
              : <Sessions host={host} space={path} />}
    </>
  )
}

function Sessions({ host, space }: { host: string; space: string }) {
  const styles = useStyles(makeStyles)
  const connected = useConnected(host)
  const { data, error, reload } = useRemote<State>(host, 'sessions:list', space)
  const [showClosed, setShowClosed] = useState(false)
  const [menu, setMenu] = useState<{ title?: string; items: MenuItem[] } | null>(null)
  const [prompt, setPrompt] = useState<PromptRequest | null>(null)
  const [failure, setFailure] = useState('')

  const allEpics = data?.epics ?? []
  const epics = allEpics.filter((e) => showClosed || !e.closed)
  const known = new Set(allEpics.map((e) => e.id))
  const sessions = data?.sessions ?? []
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
  const ask = (title: string, value: string, action: string, submit: (v: string) => Promise<unknown>) =>
    setPrompt({ title, value, action, submit: async (v) => { await submit(v); reload() } })
  const confirm = (title: string, label: string, onPress: () => unknown) => setMenu({ title, items: [{ label, danger: true, onPress }] })
  // 새 세션은 Claude가 첫 메시지를 받아야 목록에 생긴다. 그래서 만든 터미널로 바로 들어가 첫 메시지를 쓰게 한다.
  const newSession = async (epic = '') => {
    setFailure('')
    try {
      const terminal = await call<number>(host, 'sessions:new', space, epic)
      router.push({ pathname: '/terminal', params: { host, space, terminal: String(terminal), title: '새 Claude 세션' } })
    } catch (err) {
      setFailure((err as Error).message)
    }
    reload()
  }

  const epicMenu = (epic: Epic) => setMenu({
    title: epic.title,
    items: [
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
      { label: '닫기', danger: true, onPress: () => confirm(`‘${session.title}’ 탭을 닫을까요? 실행 중인 작업이 종료됩니다.`, '닫기', () => run('sessions:close', space, session.id)) },
    ],
  })

  return (
    <>
      {!connected && <Text style={styles.notice}>연결하는 중…</Text>}
      {!!(error || failure) && <Text style={styles.notice}>{failure || error}</Text>}
      <SectionList
        sections={sections}
        keyExtractor={(s) => s.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <View style={styles.actions}>
            <Pressable style={styles.action} onPress={() => newSession()}><Text style={styles.actionText}>＋ 세션</Text></Pressable>
            <Pressable style={styles.action} onPress={() => ask('새 에픽 이름', '', '추가', (title) => call(host, 'epics:add', space, title))}><Text style={styles.actionText}>＋ 에픽</Text></Pressable>
            {allEpics.some((e) => e.closed) && (
              <Pressable style={styles.action} onPress={() => setShowClosed(!showClosed)}><Text style={styles.actionText}>{showClosed ? '닫힌 에픽 숨기기' : '닫힌 에픽 보기'}</Text></Pressable>
            )}
          </View>
        }
        renderSectionHeader={({ section: { epic, data: own } }) => (
          <Pressable style={styles.epicRow} onPress={epic.id ? () => epicMenu(epic) : () => newSession()} onLongPress={epic.id ? () => epicMenu(epic) : undefined}>
            <Text style={[styles.epic, epic.closed && styles.closed]}>{epic.title} <Text style={styles.count}>{own.length}</Text>{epic.closed ? ' · 닫힘' : ''}</Text>
            <Text style={styles.epicAction}>{epic.id ? '⋯' : '＋'}</Text>
          </Pressable>
        )}
        renderItem={({ item }) => <SessionRow session={item} host={host} space={space} onMenu={() => sessionMenu(item)} />}
      />
      <Menu title={menu?.title} items={menu?.items ?? null} onClose={() => setMenu(null)} />
      <Prompt request={prompt} onClose={() => setPrompt(null)} />
    </>
  )
}

function SessionRow({ session, host, space, onMenu }: { session: Session; host: string; space: string; onMenu: () => void }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  return (
    <View style={StyleSheet.flatten([styles.session, session.unread > 0 && styles.unread, session.decisions > 0 && styles.decision])}>
      <Link href={{ pathname: '/[session]', params: { session: session.id, title: session.title, host, space } }} asChild>
        <Pressable style={styles.sessionBody} onLongPress={onMenu}>
          <Text style={styles.title} numberOfLines={2}>{session.title}</Text>
          <View style={styles.info}>
            {session.waiting > 0 && <Text style={styles.badge}>대기 {session.waiting}</Text>}
            <Text style={styles.badge}>작업 중 {session.working}</Text>
            {session.done > 0 && <Text style={styles.badge}>완료 {session.done}</Text>}
            {session.decisions > 0 && <Text style={[styles.circle, { backgroundColor: color.accent }]}>결정 필요: {session.decisions}</Text>}
            {session.unread > 0 && <Text style={[styles.circle, { backgroundColor: color.done }]}>완료된 작업: {session.unread}</Text>}
          </View>
        </Pressable>
      </Link>
      <Pressable style={styles.more} onPress={onMenu} hitSlop={6} accessibilityLabel="세션 메뉴"><Text style={styles.moreText}>⋯</Text></Pressable>
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  modes: { flexDirection: 'row', margin: 12, marginBottom: 0, padding: 3, borderRadius: 9, backgroundColor: color.bar },
  mode: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 7 },
  modeOn: { backgroundColor: color.raised },
  modeText: { fontSize: 14, color: color.muted },
  modeTextOn: { color: color.text, fontWeight: '600' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  action: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: color.bar },
  actionText: { fontSize: 14, color: color.text },
  list: { padding: 12, gap: 6 },
  notice: { padding: 16, color: color.muted, textAlign: 'center' },
  epicRow: { flexDirection: 'row', alignItems: 'center', marginTop: 14, marginBottom: 4, paddingHorizontal: 4 },
  epic: { flex: 1, fontSize: 13, fontWeight: '600', color: color.muted },
  closed: { opacity: 0.6 },
  epicAction: { paddingHorizontal: 8, fontSize: 17, color: color.muted },
  count: { fontWeight: '400' },
  session: { flexDirection: 'row', alignItems: 'center', borderRadius: 8, backgroundColor: color.bar },
  sessionBody: { flex: 1, padding: 12, gap: 6 },
  more: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 14 },
  moreText: { fontSize: 18, color: color.muted },
  unread: { borderWidth: 1, borderColor: color.done },
  decision: { borderWidth: 1, borderColor: color.accent },
  title: { fontSize: 16, color: color.text },
  info: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  badge: { fontSize: 12, paddingHorizontal: 7, borderWidth: 1, borderRadius: 9, overflow: 'hidden', color: color.muted, borderColor: color.muted },
  circle: { minWidth: 20, paddingHorizontal: 6, borderRadius: 10, lineHeight: 20, textAlign: 'center', fontSize: 12, fontWeight: '600', color: color.bg, overflow: 'hidden' },
})
