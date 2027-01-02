// 작업 공간의 Git: 변경(넣기·빼기·되돌리기·커밋·동기화·브랜치)과 커밋 목록.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useState } from 'react'
import { FlatList, Pressable, SectionList, StyleSheet, Text, TextInput, View } from 'react-native'
import { COMMITS_STEP, stagePaths } from '../../../shared/git'
import { type ChangedFile, type Commit, type GitFile, type GitState, call, refreshHosts, useRemote } from '../remote'
import Svg, { Circle, G, Path } from 'react-native-svg'
import { usePullRefresh } from './pull-refresh'
import { Loading } from './loading'
import { Toggle } from './list'
import { type Colors, font, radius, size, useStyles } from '../theme'
import { Menu, type MenuItem, type PickItem, SearchPicker } from './sheet'

type Result<T> = { value?: T; error?: string }
const time = new Intl.DateTimeFormat('ko', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const fileName = (file: string) => file.slice(file.lastIndexOf('/') + 1)
const fileDir = (file: string) => file.slice(0, Math.max(0, file.lastIndexOf('/')))

// 저장소 상태를 읽고, 작업을 하나씩 실행한다.
function useGit(host: string, space: string, limit: number, all = false) {
  const { data, error, reload } = useRemote<Result<GitState | null>>(host, 'git', space, 'load', limit, all)
  const [busy, setBusy] = useState('')
  const [failure, setFailure] = useState('')
  const run = async (action: string, ...args: unknown[]) => {
    if (busy) return false
    setBusy(action)
    setFailure('')
    try {
      const result = await call<Result<unknown>>(host, 'git', space, action, ...args)
      if (result.error) setFailure(result.error)
      return !result.error
    } catch (err) {
      setFailure((err as Error).message)
      return false
    } finally {
      setBusy('')
      reload()
    }
  }
  return { state: data?.value, loaded: !!data, error: failure || data?.error || error, busy, run }
}

function FileRow({ file, state, action, disabled, onPress, onLongPress }: { file: { path: string; from?: string }; state: string; action?: string; disabled?: boolean; onPress?: () => void; onLongPress?: () => void }) {
  const styles = useStyles(makeStyles)
  return (
    <Pressable style={styles.row} disabled={disabled || !onPress} onPress={onPress} onLongPress={onLongPress}>
      <View style={{ flex: 1 }}>
        <Text style={styles.name} numberOfLines={1}>{fileName(file.path)}</Text>
        {!!(fileDir(file.path) || file.from) && <Text style={styles.small} numberOfLines={1}>{file.from ? `← ${file.from}` : fileDir(file.path)}</Text>}
      </View>
      <Text style={styles.state}>{state}</Text>
      {!!action && <Text style={styles.rowAction}>{action}</Text>}
    </Pressable>
  )
}

export function Changes({ host, space }: { host: string; space: string }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { state, loaded, error, busy, run } = useGit(host, space, 1)
  const [message, setMessage] = useState('')
  const [menu, setMenu] = useState<{ title?: string; items: MenuItem[] } | null>(null)
  const [picking, setPicking] = useState(false)
  const { attach: pullAttach, indicator: pullIndicator, refreshControl: pullControl } = usePullRefresh(() => refreshHosts([host]))
  if (loaded && state === null) return <Text style={styles.notice}>Git 저장소가 아닙니다</Text>
  if (!state) return <Loading host={host} label="변경 사항 불러오는 중" error={error} />

  const staged = state.files.filter((f) => f.staged)
  const unstaged = state.files.filter((f) => f.unstaged)
  const commitAll = !staged.length // 스테이지한 게 없으면 모든 변경을 커밋한다
  const count = commitAll ? state.files.length : staged.length
  const commit = async () => {
    const sent = message
    if (await run('commit', sent, commitAll)) setMessage((now) => (now === sent ? '' : now))
  }
  // 작업 중인 변경을 버린다. 스테이지한 내용은 남고, 새 파일은 휴지통으로 간다.
  const discard = (paths: string[], what: string) => setMenu({
    title: `${what}의 변경을 되돌릴까요? 새 파일은 휴지통으로 갑니다.`,
    items: [{ label: '되돌리기', danger: true, onPress: () => run('discard', paths) }],
  })
  // 브랜치 모달: 이 컴퓨터의 브랜치와 원격 브랜치를 검색해 골라 바꾸고, 새 브랜치도 여기서 만든다
  const branchItems: PickItem[] = [
    ...state.branches.local.map((name) => ({ key: `l:${name}`, label: name, group: '이 컴퓨터', checked: name === state.branch })),
    ...state.branches.remote.map((name) => ({ key: `r:${name}`, label: name, group: '원격' })),
  ]
  const must = async (ok: Promise<boolean>, what: string) => { if (!await ok) throw new Error(`${what}하지 못했습니다`) }
  // 동기화 대신 할 일을 하나씩 버튼으로: 가져오기 · 받기(↓뒤처진 커밋) · 올리기(↑앞선 커밋)
  const actions: [string, string, string][] = [
    ['fetch', '가져오기', '가져오는 중…'],
    ['pull', `받기${state.behind ? ` ↓${state.behind}` : ''}`, '받는 중…'],
    ['push', `올리기${state.ahead ? ` ↑${state.ahead}` : ''}`, '올리는 중…'],
  ]
  const sections = [
    ...(staged.length ? [{ title: '스테이지됨', data: staged, staged: true }] : []),
    { title: '변경', data: unstaged, staged: false },
  ]

  return (
    <>
      <View style={{ flex: 1 }}>
        {pullIndicator}
        <SectionList
          ref={pullAttach}
          refreshControl={pullControl}
          sections={sections}
          keyExtractor={(f) => f.path}
          contentContainerStyle={styles.list}
          stickySectionHeadersEnabled={false}
          ListHeaderComponent={
            <View style={{ gap: 10 }}>
              {/* 브랜치 이름을 누르면 브랜치 모달 */}
              <Pressable style={({ pressed }) => [styles.branchPick, pressed && { opacity: 0.6 }]} disabled={!!busy} onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel="브랜치 바꾸기">
                <BranchIcon color={color.muted} />
                <Text style={styles.branch} numberOfLines={1}>{state.branch}</Text>
                <Text style={styles.caret}>▾</Text>
              </Pressable>
              <View style={styles.actions}>
                {actions.map(([op, label, doing]) => (
                  <Pressable key={op} style={({ pressed }) => [styles.button, styles.action, pressed && { opacity: 0.6 }, !!busy && busy !== op && { opacity: 0.5 }]} disabled={!!busy} onPress={() => run(op)}>
                    <Text style={styles.buttonText} numberOfLines={1}>{busy === op ? doing : label}</Text>
                  </Pressable>
                ))}
              </View>
              <TextInput style={styles.input} value={message} onChangeText={setMessage} placeholder="커밋 메시지" placeholderTextColor={color.muted} multiline />
              <Pressable style={[styles.primary, (!message.trim() || !count || !!busy) && styles.off]} disabled={!message.trim() || !count || !!busy} onPress={commit}>
                <Text style={[styles.primaryText, (!message.trim() || !count || !!busy) && { color: color.gutter }]}>{busy === 'commit' ? '커밋하는 중…' : `커밋 ${count}`}</Text>
              </Pressable>
              {!!error && <Text style={styles.error}>{error}</Text>}
            </View>
          }
          renderSectionHeader={({ section }) => (
            <View style={styles.headingRow}>
              <Text style={styles.heading}>{section.title} <Text style={styles.count}>{section.data.length}</Text></Text>
              {/* 변경 묶음: 모두 되돌리기(⋯ 메뉴에 있던 것)와 모두 넣기 */}
              {section.data.length > 0 && !section.staged && (
                <Pressable disabled={!!busy} onPress={() => discard(section.data.map((f) => f.path), '모든 파일')} style={{ marginRight: 14 }}>
                  <Text style={[styles.link, { color: color.error }]}>모두 되돌리기</Text>
                </Pressable>
              )}
              {section.data.length > 0 && (
                <Pressable disabled={!!busy} onPress={() => run(section.staged ? 'unstage' : 'stage', section.staged ? stagePaths(section.data) : section.data.map((f) => f.path))}>
                  <Text style={styles.link}>{section.staged ? '모두 빼기' : '모두 넣기'}</Text>
                </Pressable>
              )}
            </View>
          )}
          renderSectionFooter={({ section }) => (section.data.length ? null : <Text style={styles.small}>변경 없음</Text>)}
          renderItem={({ item, section }) => (
            <FileRow
              file={item}
              state={section.staged ? item.index : item.work}
              action={section.staged ? '빼기' : '넣기'}
              disabled={!!busy}
              onPress={() => run(section.staged ? 'unstage' : 'stage', section.staged ? stagePaths([item as GitFile]) : [item.path])}
              onLongPress={section.staged ? undefined : () => discard([item.path], fileName(item.path))}
            />
          )}
        />
      </View>
      <Menu title={menu?.title} items={menu?.items ?? null} onClose={() => setMenu(null)} />
      <SearchPicker
        open={picking}
        title="브랜치 바꾸기"
        items={branchItems}
        placeholder="브랜치 검색"
        createLabel="새 브랜치 만들기"
        onPick={(item) => must(run(item.group === '원격' ? 'switchToRemote' : 'switchTo', item.label), '브랜치를 바꾸지')}
        onCreate={(name) => must(run('createBranch', name), '브랜치를 만들지')}
        onClose={() => setPicking(false)}
      />
    </>
  )
}

function BranchIcon({ color }: { color: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
      <Circle cx={4.5} cy={3.5} r={1.8} stroke={color} strokeWidth={1.4} />
      <Circle cx={4.5} cy={12.5} r={1.8} stroke={color} strokeWidth={1.4} />
      <Circle cx={11.5} cy={5} r={1.8} stroke={color} strokeWidth={1.4} />
      <Path d="M4.5 5.3v5.4M11.5 6.8c0 2.6-3 2.4-6.2 4" stroke={color} strokeWidth={1.4} strokeLinecap="round" />
    </Svg>
  )
}

// '모든 브랜치'는 한 번 켜면 다시 열어도 켜진 채로 둔다(데스크톱의 graphAll과 같은 뜻).
const GRAPH_ALL_KEY = 'graphAll'
let graphAll = false
const graphAllLoaded = AsyncStorage.getItem(GRAPH_ALL_KEY).then((v) => { graphAll = v === '1' }, () => {})

function useGraphAll() {
  const [all, setAll] = useState(graphAll)
  useEffect(() => { graphAllLoaded.then(() => setAll(graphAll)) }, [])
  const change = (on: boolean) => {
    graphAll = on
    setAll(on)
    AsyncStorage.setItem(GRAPH_ALL_KEY, on ? '1' : '0').catch(() => {})
  }
  return [all, change] as const
}

export function Graph({ host, space }: { host: string; space: string }) {
  const styles = useStyles(makeStyles)
  const [limit, setLimit] = useState(COMMITS_STEP)
  const [all, setAll] = useGraphAll()
  const { state, loaded, error } = useGit(host, space, limit, all)
  const [open, setOpen] = useState<string | null>(null)
  const { attach: pullAttach, indicator: pullIndicator, refreshControl: pullControl } = usePullRefresh(() => refreshHosts([host]))
  if (loaded && state === null) return <Text style={styles.notice}>Git 저장소가 아닙니다</Text>
  if (!state) return <Loading host={host} label="커밋 기록 불러오는 중" error={error} />
  const lanes = Math.max(1, ...state.commits.map((c) => Math.max(c.column, ...c.top, ...c.pass, ...c.bottom, c.stub ?? 0) + 1))

  // ponytail: 가지 선은 그리지 않고 커밋을 시간순으로만 늘어놓는다. 휴대폰에서 가지를 봐야 하면 데스크톱의 레인 그리기를 옮길 것.
  return (
    <View style={{ flex: 1 }}>
      {pullIndicator}
      <FlatList
        ref={pullAttach}
        refreshControl={pullControl}
        data={state.commits}
        keyExtractor={(c) => c.hash}
        contentContainerStyle={styles.graphList}
        ListHeaderComponent={(
          <View style={styles.row}>
            <Text style={[styles.small, { flex: 1 }]}>모든 브랜치</Text>
            <Toggle value={all} onChange={setAll} label="모든 브랜치" />
          </View>
        )}
        ListEmptyComponent={<Text style={styles.notice}>커밋이 없습니다</Text>}
        ListFooterComponent={state.more ? (
          <Pressable style={styles.button} onPress={() => setLimit(limit + COMMITS_STEP)}><Text style={[styles.buttonText, { textAlign: 'center' }]}>더 보기</Text></Pressable>
        ) : undefined}
        renderItem={({ item, index }) => <CommitRow host={host} space={space} commit={item} lanes={lanes} first={index === 0} open={open === item.hash} onPress={() => setOpen(open === item.hash ? null : item.hash)} />}
      />
    </View>
  )
}

// 브랜치 그래프(데스크톱 그래프 탭과 같은 레인 배치, 호스트의 layoutGraph가 정한다)
const LANE = 12
const LANE_COLORS = ['#eda65a', '#7cc08a', '#6ea8e0', '#c58be0', '#e07f7f', '#62c2c0']
const laneX = (lane: number) => lane * LANE + LANE / 2
const laneColor = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length]
const DOT_Y = 20 // 커밋 점의 높이: 제목 첫 줄 가운데

// 줄마다 높이가 달라(제목 줄 수, 펼친 파일 목록) 그린 줄의 높이를 재서 선을 그 끝까지 잇는다.
function Lanes({ commit, lanes, first, height }: { commit: Commit; lanes: number; first: boolean; height: number }) {
  const line = (from: number, y1: number, to: number, y2: number, lane: number, key: string, dash = false) => (
    <Path key={key} d={`M${laneX(from)} ${y1}C${laneX(from)} ${(y1 + y2) / 2} ${laneX(to)} ${(y1 + y2) / 2} ${laneX(to)} ${y2}`} stroke={laneColor(lane)} strokeWidth={1.5} strokeDasharray={dash ? '3 3' : undefined} fill="none" />
  )
  const dash = (lane: number) => commit.dashed && lane === 0
  const end = Math.min(height, DOT_Y + 28) // 부모로 가는 곡선은 점 가까이에서 꺾고, 나머지는 곧게 내려간다
  return (
    <Svg width={lanes * LANE} height={height}>
      {commit.pass.map((lane) => line(lane, first ? DOT_Y : 0, lane, height, lane, `p${lane}`, dash(lane)))}
      {commit.top.map((lane) => line(lane, 0, commit.column, DOT_Y, lane, `t${lane}`, dash(lane)))}
      {commit.bottom.map((lane) => (
        <G key={`b${lane}`}>
          {line(commit.column, DOT_Y, lane, end, lane, `bc${lane}`)}
          {height > end && <Path d={`M${laneX(lane)} ${end}V${height}`} stroke={laneColor(lane)} strokeWidth={1.5} />}
        </G>
      ))}
      {commit.stub !== null && (
        <>
          {line(commit.column, DOT_Y, commit.stub, 6, commit.stub, 'stub')}
          <Circle cx={laneX(commit.stub)} cy={6} r={2.5} stroke={laneColor(commit.stub)} fill="none" />
        </>
      )}
      <Circle cx={laneX(commit.column)} cy={DOT_Y} r={4} fill={laneColor(commit.column)} />
    </Svg>
  )
}

function CommitRow({ host, space, commit, lanes, first, open, onPress }: { host: string; space: string; commit: Commit; lanes: number; first: boolean; open: boolean; onPress: () => void }) {
  const styles = useStyles(makeStyles)
  const [height, setHeight] = useState(56)
  return (
    <View style={styles.commit} onLayout={(e) => setHeight(Math.ceil(e.nativeEvent.layout.height))}>
      {/* 선 그림은 줄 높이에 끼지 않게 띄워 둔다. 끼면 펼쳤다 접어도 그림 높이 때문에 줄이 줄어들지 않는다 */}
      <View style={[styles.lanes, { width: lanes * LANE }]}>
        <View style={StyleSheet.absoluteFill}><Lanes commit={commit} lanes={lanes} first={first} height={height} /></View>
      </View>
      <View style={{ flex: 1, paddingVertical: 8 }}>
        <Pressable onPress={onPress} style={{ gap: 4 }}>
          <Text style={styles.name}>{commit.subject}</Text>
          <View style={styles.meta}>
            {commit.refs.map((ref) => (
              <Text key={ref} style={[styles.ref, ref.startsWith('HEAD') && styles.refHead, ref.startsWith('tag: ') && styles.refTag]}>{ref.replace('HEAD -> ', '').replace('tag: ', '')}</Text>
            ))}
            <Text style={styles.small}>{commit.hash.slice(0, 7)} · {commit.author} · {time.format(commit.time)}</Text>
          </View>
        </Pressable>
        {open && <CommitFiles host={host} space={space} hash={commit.hash} />}
      </View>
    </View>
  )
}

function CommitFiles({ host, space, hash }: { host: string; space: string; hash: string }) {
  const styles = useStyles(makeStyles)
  const { data, error } = useRemote<Result<ChangedFile[]>>(host, 'git', space, 'commitFiles', hash)
  if (!data) return <Loading host={host} label="커밋 여는 중" error={error} inline />
  if (data.error) return <Text style={styles.error}>{data.error}</Text>
  return <View style={{ gap: 2, marginTop: 6 }}>{data.value!.map((f) => <FileRow key={f.path} file={f} state={f.state} />)}</View>
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 16, gap: 8, paddingBottom: 48 },
  graphList: { padding: 16, paddingBottom: 48 },
  notice: { padding: 16, color: color.muted, textAlign: 'center' },
  branchPick: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: size.lg, paddingHorizontal: 16, borderRadius: radius.lg, backgroundColor: color.card },
  branch: { flex: 1, fontSize: font.body, fontWeight: '600', color: color.text },
  caret: { fontSize: font.meta, color: color.muted },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, alignItems: 'center' },
  button: { height: size.lg, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: color.card },
  buttonText: { fontSize: font.body, color: color.text },
  input: { minHeight: size.lg, paddingHorizontal: 15, paddingVertical: 10, fontSize: font.body, color: color.text, borderRadius: radius.md, borderWidth: 1, borderColor: color.line, backgroundColor: color.card },
  primary: { height: size.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: color.accent },
  off: { backgroundColor: color.fill },
  primaryText: { fontSize: font.body, fontWeight: '600', color: color.onAccent },
  error: { color: color.error },
  headingRow: { flexDirection: 'row', alignItems: 'center', marginTop: 16, marginBottom: 0, paddingHorizontal: 16 },
  heading: { flex: 1, fontSize: font.meta, fontWeight: '600', color: color.muted },
  count: { fontWeight: '400' },
  link: { fontSize: font.meta, color: color.accentText },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: size.lg, paddingVertical: 10, paddingHorizontal: 16, borderRadius: radius.lg, backgroundColor: color.card },
  name: { fontSize: font.body, color: color.text },
  small: { fontSize: font.meta, color: color.muted },
  state: { width: 16, fontSize: font.meta, fontWeight: '600', color: color.accentText, textAlign: 'center' },
  rowAction: { fontSize: font.meta, color: color.muted },
  commit: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, backgroundColor: color.card }, // 줄 사이를 띄우지 않아야 선이 이어진다
  lanes: { alignSelf: 'stretch', overflow: 'hidden' },
  refHead: { color: color.onAccent, backgroundColor: color.accent },
  refTag: { color: color.muted, borderColor: color.line },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  ref: { fontSize: font.caption, paddingHorizontal: 6, borderRadius: radius.full, overflow: 'hidden', color: color.accentText, borderWidth: 1, borderColor: color.accent },
})
