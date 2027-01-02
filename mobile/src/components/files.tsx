// 작업 공간의 파일. 폴더를 누르면 그 자리에서 아래로 펼쳐지고(트리), 파일을 누르면 내용을 보고 고친다. ⋯ 메뉴로 이름 변경·복제·삭제한다.
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { type Entry, call, refreshHosts, useRemote } from '../remote'
import { usePullRefresh } from './pull-refresh'
import { Loading } from './loading'
import { type Colors, font, radius, size, useColors, useStyles } from '../theme'
import { FileIcon, fileKind } from './file-icons'
import { Menu, type MenuItem, Prompt, type PromptRequest } from './sheet'

type Result = { error?: string } | undefined | null
type Row = { entry: Entry; path: string; depth: number } | { loading: string; depth: number }

// 펼친 폴더는 탭을 옮겼다 와도 남게 작업 공간별로 기억한다.
const opened = new Map<string, string[]>()

export function Files({ host, space }: { host: string; space: string }) {
  const styles = useStyles(makeStyles)
  const router = useRouter()
  const color = useColors()
  const remember = `${host}\n${space}`
  const [open, setOpen] = useState<string[]>(() => opened.get(remember) ?? [])
  const { data: fresh, error, reload } = useRemote<Record<string, Entry[]>>(host, 'files:list', space, ['', ...open])
  // 폴더를 펼치면 요청이 바뀌어 새로 받는다. 받는 동안 지금 보이는 트리를 그대로 둔다.
  const [kept, setKept] = useState(fresh)
  if (fresh && fresh !== kept) setKept(fresh)
  const data = fresh ?? kept
  const { attach: pullAttach, indicator: pullIndicator, refreshControl: pullControl } = usePullRefresh(() => refreshHosts([host]))
  const [menu, setMenu] = useState<{ title?: string; items: MenuItem[] } | null>(null)
  const [prompt, setPrompt] = useState<PromptRequest | null>(null)
  const [failure, setFailure] = useState('')
  const toggle = (dir: string) => {
    // 접으면 그 안에서 펼쳐 둔 폴더도 함께 접는다.
    const next = open.includes(dir) ? open.filter((d) => d !== dir && !d.startsWith(`${dir}/`)) : [...open, dir].sort()
    opened.set(remember, next)
    setOpen(next)
  }
  const rows: Row[] = []
  const walk = (dir: string, depth: number) => {
    const list = data?.[dir]
    if (!list) { rows.push({ loading: dir, depth }); return }
    for (const entry of list) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      rows.push({ entry, path, depth })
      if (entry.dir && open.includes(path)) walk(path, depth + 1)
    }
  }
  if (data) walk('', 0)

  // 실패를 돌려주는 요청({ error })도 예외로 바꾼다. 이름 입력 창은 예외를 창 안에 보여 준다.
  const request = async (method: string, ...params: unknown[]) => {
    const result = await call<Result>(host, method, space, ...params)
    reload()
    if (result?.error) throw new Error(result.error)
  }
  const run = (method: string, ...params: unknown[]) => { setFailure(''); request(method, ...params).catch((err: Error) => setFailure(err.message)) }
  const ask = (title: string, value: string, action: string, submit: (v: string) => Promise<unknown>) => setPrompt({ title, value, action, submit })
  const create = (dir: string, folder: boolean) => ask(folder ? '새 폴더 이름' : '새 파일 이름', '', '만들기', async (name) => {
    await request('files:create', dir, name, folder)
    if (dir && !open.includes(dir)) toggle(dir)
  })
  const entryMenu = (entry: Entry, file: string) => {
    setMenu({
      title: entry.name,
      items: [
        ...(entry.dir ? [{ label: '이 폴더에 새 파일', onPress: () => create(file, false) }, { label: '이 폴더에 새 폴더', onPress: () => create(file, true) }] : []),
        { label: '이름 변경', onPress: () => ask('새 이름', entry.name, '변경', (name) => request('files:rename', file, name)) },
        { label: '복제', onPress: () => run('files:duplicate', file) },
        { label: '휴지통으로', danger: true, onPress: () => setMenu({ title: `‘${entry.name}’을(를) 휴지통으로 옮길까요?`, items: [{ label: '휴지통으로', danger: true, onPress: () => run('files:trash', file) }] }) },
      ],
    })
  }

  if (!data) return <Loading host={host} label="파일 불러오는 중" error={error} />
  return (
    <>
      <View style={{ flex: 1 }}>
        {pullIndicator}
        <FlatList
          ref={pullAttach}
          refreshControl={pullControl}
          data={rows}
          keyExtractor={(row) => ('loading' in row ? `…${row.loading}` : row.path)}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            <View style={{ gap: 8, paddingBottom: 8 }}>
              <View style={styles.actions}>
                <Pressable style={styles.action} onPress={() => create('', false)}><Text style={styles.actionText}>＋ 파일</Text></Pressable>
                <Pressable style={styles.action} onPress={() => create('', true)}><Text style={styles.actionText}>＋ 폴더</Text></Pressable>
              </View>
              {!!failure && <Text style={styles.error}>{failure}</Text>}
            </View>
          }
          ListEmptyComponent={<Text style={styles.muted}>비어 있습니다</Text>}
          renderItem={({ item: row, index }) => {
            // 트리는 한 묶음으로: 줄은 붙이고 처음과 끝만 둥글게 한다
            const edge = [index === 0 && styles.first, index === rows.length - 1 && styles.last]
            const indent = { paddingLeft: 10 + row.depth * 16 }
            if ('loading' in row) return <Text style={[styles.muted, styles.loading, styles.tree, indent, edge]}>여는 중…</Text>
            const { entry, path } = row
            return (
              <>
                <View style={[styles.row, edge]}>
                  {entry.dir
                    ? (
                        <Pressable style={[styles.body, indent]} onPress={() => toggle(path)} onLongPress={() => entryMenu(entry, path)}>
                          <Text style={styles.icon}>{open.includes(path) ? '▾' : '▸'}</Text><FileIcon kind={fileKind(entry.name, true, open.includes(path))} color={color.muted} /><Text style={styles.name} numberOfLines={1}>{entry.name}</Text>
                        </Pressable>
                      )
                    : (
                        <Pressable style={[styles.body, indent]} onPress={() => router.push({ pathname: '/file', params: { host, space, path } })} onLongPress={() => entryMenu(entry, path)}>
                          <Text style={styles.icon}> </Text><FileIcon kind={fileKind(entry.name, false)} color={color.muted} /><Text style={styles.name} numberOfLines={1}>{entry.name}</Text>
                        </Pressable>
                      )}
                  <Pressable style={styles.more} onPress={() => entryMenu(entry, path)} hitSlop={6} accessibilityLabel="파일 메뉴"><Text style={styles.moreText}>⋯</Text></Pressable>
                </View>
                {entry.dir && open.includes(path) && data?.[path]?.length === 0 && <Text style={[styles.muted, styles.loading, styles.tree, { paddingLeft: 10 + (row.depth + 1) * 16 }]}>비어 있음</Text>}
              </>
            )
          }}
        />
      </View>
      <Menu title={menu?.title} items={menu?.items ?? null} onClose={() => setMenu(null)} />
      <Prompt request={prompt} onClose={() => setPrompt(null)} />
    </>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 16 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { height: size.md, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.full, backgroundColor: color.fill },
  actionText: { fontSize: font.body, fontWeight: '600', color: color.text },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: color.card },
  tree: { backgroundColor: color.card },
  first: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  last: { borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: size.lg, paddingVertical: 10, paddingHorizontal: 16 },
  icon: { width: 10, fontSize: 11, color: color.muted, marginRight: -2 },
  name: { flex: 1, fontSize: font.body, lineHeight: 22, color: color.text },
  more: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 12 },
  moreText: { fontSize: 16, color: color.muted },
  muted: { padding: 16, color: color.muted, textAlign: 'center' },
  loading: { padding: 0, paddingVertical: 8, textAlign: 'left', fontSize: font.meta },
  error: { color: color.error },
})
