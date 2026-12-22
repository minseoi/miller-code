// 작업 공간의 Git: 변경(넣기·빼기·커밋·동기화)과 커밋 목록. 되돌리기와 브랜치 바꾸기는 데스크톱에서 한다.
import { useState } from 'react'
import { FlatList, Pressable, SectionList, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { COMMITS_STEP, stagePaths } from '../../../shared/git'
import { type ChangedFile, type Commit, type GitFile, type GitState, call, useRemote } from '../remote'
import { type Colors, useStyles } from '../theme'
import { Menu } from './sheet'

type Result<T> = { value?: T; error?: string }
const time = new Intl.DateTimeFormat('ko', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const fileName = (file: string) => file.slice(file.lastIndexOf('/') + 1)
const fileDir = (file: string) => file.slice(0, Math.max(0, file.lastIndexOf('/')))

// 저장소 상태를 읽고, 작업을 하나씩 실행한다.
function useGit(space: string, limit: number, all = false) {
  const { data, error, reload } = useRemote<Result<GitState | null>>('git', space, 'load', limit, all)
  const [busy, setBusy] = useState('')
  const [failure, setFailure] = useState('')
  const run = async (action: string, ...args: unknown[]) => {
    if (busy) return false
    setBusy(action)
    setFailure('')
    try {
      const result = await call<Result<unknown>>('git', space, action, ...args)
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

function FileRow({ file, state, action, disabled, onPress }: { file: { path: string; from?: string }; state: string; action?: string; disabled?: boolean; onPress?: () => void }) {
  const styles = useStyles(makeStyles)
  return (
    <Pressable style={styles.row} disabled={disabled || !onPress} onPress={onPress}>
      <View style={{ flex: 1 }}>
        <Text style={styles.name} numberOfLines={1}>{fileName(file.path)}</Text>
        {!!(fileDir(file.path) || file.from) && <Text style={styles.small} numberOfLines={1}>{file.from ? `← ${file.from}` : fileDir(file.path)}</Text>}
      </View>
      <Text style={styles.state}>{state}</Text>
      {!!action && <Text style={styles.rowAction}>{action}</Text>}
    </Pressable>
  )
}

export function Changes({ space }: { space: string }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { state, loaded, error, busy, run } = useGit(space, 1)
  const [message, setMessage] = useState('')
  const [menu, setMenu] = useState(false)
  if (loaded && state === null) return <Text style={styles.notice}>Git 저장소가 아닙니다</Text>
  if (!state) return <Text style={styles.notice}>{error || '읽는 중…'}</Text>

  const staged = state.files.filter((f) => f.staged)
  const unstaged = state.files.filter((f) => f.unstaged)
  const commitAll = !staged.length // 스테이지한 게 없으면 모든 변경을 커밋한다
  const count = commitAll ? state.files.length : staged.length
  const commit = async () => {
    const sent = message
    if (await run('commit', sent, commitAll)) setMessage((now) => (now === sent ? '' : now))
  }
  const sections = [
    ...(staged.length ? [{ title: '스테이지됨', data: staged, staged: true }] : []),
    { title: '변경', data: unstaged, staged: false },
  ]

  return (
    <>
      <SectionList
        sections={sections}
        keyExtractor={(f) => f.path}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <View style={styles.branchRow}>
              <Text style={styles.branch} numberOfLines={1}>{state.branch}</Text>
              <Pressable style={styles.button} disabled={!!busy} onPress={() => run('sync')}>
                <Text style={styles.buttonText}>{busy === 'sync' ? '동기화 중…' : `동기화${state.behind ? ` ↓${state.behind}` : ''}${state.ahead ? ` ↑${state.ahead}` : ''}`}</Text>
              </Pressable>
              <Pressable style={styles.button} disabled={!!busy} onPress={() => setMenu(true)}><Text style={styles.buttonText}>⋯</Text></Pressable>
            </View>
            <TextInput style={styles.input} value={message} onChangeText={setMessage} placeholder="커밋 메시지" placeholderTextColor={color.muted} multiline />
            <Pressable style={[styles.primary, (!message.trim() || !count || !!busy) && { opacity: 0.4 }]} disabled={!message.trim() || !count || !!busy} onPress={commit}>
              <Text style={styles.primaryText}>{busy === 'commit' ? '커밋하는 중…' : `커밋 ${count}`}</Text>
            </Pressable>
            {!!error && <Text style={styles.error}>{error}</Text>}
          </View>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.headingRow}>
            <Text style={styles.heading}>{section.title} <Text style={styles.count}>{section.data.length}</Text></Text>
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
          />
        )}
      />
      <Menu
        items={menu ? [
          { label: '가져오기 (fetch)', onPress: () => run('fetch') },
          { label: '받기 (pull)', onPress: () => run('pull') },
          { label: '올리기 (push)', onPress: () => run('push') },
        ] : null}
        onClose={() => setMenu(false)}
      />
    </>
  )
}

export function Graph({ space }: { space: string }) {
  const styles = useStyles(makeStyles)
  const [limit, setLimit] = useState(COMMITS_STEP)
  const [all, setAll] = useState(false)
  const { state, loaded, error } = useGit(space, limit, all)
  const [open, setOpen] = useState<string | null>(null)
  if (loaded && state === null) return <Text style={styles.notice}>Git 저장소가 아닙니다</Text>
  if (!state) return <Text style={styles.notice}>{error || '읽는 중…'}</Text>

  // ponytail: 가지 선은 그리지 않고 커밋을 시간순으로만 늘어놓는다. 휴대폰에서 가지를 봐야 하면 데스크톱의 레인 그리기를 옮길 것.
  return (
    <FlatList
      data={state.commits}
      keyExtractor={(c) => c.hash}
      contentContainerStyle={styles.list}
      ListHeaderComponent={(
        <View style={styles.row}>
          <Text style={[styles.small, { flex: 1 }]}>모든 브랜치</Text>
          <Switch value={all} onValueChange={setAll} />
        </View>
      )}
      ListEmptyComponent={<Text style={styles.notice}>커밋이 없습니다</Text>}
      ListFooterComponent={state.more ? (
        <Pressable style={styles.button} onPress={() => setLimit(limit + COMMITS_STEP)}><Text style={[styles.buttonText, { textAlign: 'center' }]}>더 보기</Text></Pressable>
      ) : undefined}
      renderItem={({ item }) => <CommitRow space={space} commit={item} open={open === item.hash} onPress={() => setOpen(open === item.hash ? null : item.hash)} />}
    />
  )
}

function CommitRow({ space, commit, open, onPress }: { space: string; commit: Commit; open: boolean; onPress: () => void }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.commit}>
      <Pressable onPress={onPress} style={{ gap: 4 }}>
        <Text style={styles.name}>{commit.subject}</Text>
        <View style={styles.meta}>
          {commit.refs.map((ref) => <Text key={ref} style={styles.ref}>{ref}</Text>)}
          <Text style={styles.small}>{commit.hash.slice(0, 7)} · {commit.author} · {time.format(commit.time)}</Text>
        </View>
      </Pressable>
      {open && <CommitFiles space={space} hash={commit.hash} />}
    </View>
  )
}

function CommitFiles({ space, hash }: { space: string; hash: string }) {
  const styles = useStyles(makeStyles)
  const { data, error } = useRemote<Result<ChangedFile[]>>('git', space, 'commitFiles', hash)
  if (!data) return <Text style={styles.small}>{error || '읽는 중…'}</Text>
  if (data.error) return <Text style={styles.error}>{data.error}</Text>
  return <View style={{ gap: 2, marginTop: 6 }}>{data.value!.map((f) => <FileRow key={f.path} file={f} state={f.state} />)}</View>
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 12, gap: 4, paddingBottom: 48 },
  notice: { padding: 16, color: color.muted, textAlign: 'center' },
  branchRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  branch: { flex: 1, fontSize: 15, fontWeight: '600', color: color.text },
  button: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: color.bar },
  buttonText: { fontSize: 14, color: color.text },
  input: { minHeight: 44, padding: 10, fontSize: 15, color: color.text, borderRadius: 8, borderWidth: 1, borderColor: color.line, backgroundColor: color.bar },
  primary: { alignItems: 'center', padding: 12, borderRadius: 8, backgroundColor: color.accent },
  primaryText: { fontSize: 15, fontWeight: '600', color: color.onAccent },
  error: { color: color.error },
  headingRow: { flexDirection: 'row', alignItems: 'center', marginTop: 14, marginBottom: 4, paddingHorizontal: 4 },
  heading: { flex: 1, fontSize: 13, fontWeight: '600', color: color.muted },
  count: { fontWeight: '400' },
  link: { fontSize: 13, color: color.accent },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 8, backgroundColor: color.bar },
  name: { fontSize: 15, color: color.text },
  small: { fontSize: 12, color: color.muted },
  state: { width: 16, fontSize: 13, fontWeight: '600', color: color.accent, textAlign: 'center' },
  rowAction: { fontSize: 13, color: color.muted },
  commit: { padding: 10, borderRadius: 8, backgroundColor: color.bar },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  ref: { fontSize: 11, paddingHorizontal: 6, borderRadius: 8, overflow: 'hidden', color: color.accent, borderWidth: 1, borderColor: color.accent },
})
