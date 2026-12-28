// 작업 공간의 파일. 폴더를 눌러 들어가고, 파일을 누르면 내용을 보고 고친다. ⋯ 메뉴로 이름 변경·복제·삭제한다.
import { Link } from 'expo-router'
import { useState } from 'react'
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { type Entry, call, refreshHosts, useRemote } from '../remote'
import { usePullRefresh } from './pull-refresh'
import { Loading } from './loading'
import { type Colors, useStyles } from '../theme'
import { Menu, type MenuItem, Prompt, type PromptRequest } from './sheet'

type Result = { error?: string } | undefined | null

export function Files({ host, space }: { host: string; space: string }) {
  const styles = useStyles(makeStyles)
  const [dir, setDir] = useState('')
  const { data, error, reload } = useRemote<Record<string, Entry[]>>(host, 'files:list', space, [dir])
  const { attach: pullAttach, indicator: pullIndicator, refreshControl: pullControl } = usePullRefresh(() => refreshHosts([host]))
  const [menu, setMenu] = useState<{ title?: string; items: MenuItem[] } | null>(null)
  const [prompt, setPrompt] = useState<PromptRequest | null>(null)
  const [failure, setFailure] = useState('')
  const entries = data?.[dir]
  const parts = dir ? dir.split('/') : []
  const join = (name: string) => (dir ? `${dir}/${name}` : name)

  // 실패를 돌려주는 요청({ error })도 예외로 바꾼다. 이름 입력 창은 예외를 창 안에 보여 준다.
  const request = async (method: string, ...params: unknown[]) => {
    const result = await call<Result>(host, method, space, ...params)
    reload()
    if (result?.error) throw new Error(result.error)
  }
  const run = (method: string, ...params: unknown[]) => { setFailure(''); request(method, ...params).catch((err: Error) => setFailure(err.message)) }
  const ask = (title: string, value: string, action: string, submit: (v: string) => Promise<unknown>) => setPrompt({ title, value, action, submit })
  const entryMenu = (entry: Entry) => {
    const file = join(entry.name)
    setMenu({
      title: entry.name,
      items: [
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
          data={entries ?? []}
          keyExtractor={(e) => e.name}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            <View style={{ gap: 8, paddingBottom: 8 }}>
              <View style={styles.actions}>
                <Pressable style={styles.action} onPress={() => ask('새 파일 이름', '', '만들기', (name) => request('files:create', dir, name, false))}><Text style={styles.actionText}>＋ 파일</Text></Pressable>
                <Pressable style={styles.action} onPress={() => ask('새 폴더 이름', '', '만들기', (name) => request('files:create', dir, name, true))}><Text style={styles.actionText}>＋ 폴더</Text></Pressable>
              </View>
              <View style={styles.crumbs}>
                <Pressable onPress={() => setDir('')}><Text style={[styles.crumb, !dir && styles.here]}>작업 공간</Text></Pressable>
                {parts.map((part, i) => (
                  <Pressable key={i} onPress={() => setDir(parts.slice(0, i + 1).join('/'))}>
                    <Text style={[styles.crumb, i === parts.length - 1 && styles.here]}>/ {part}</Text>
                  </Pressable>
                ))}
              </View>
              {!!failure && <Text style={styles.error}>{failure}</Text>}
            </View>
          }
          ListEmptyComponent={entries ? <Text style={styles.muted}>비어 있습니다</Text> : <Loading host={host} label="폴더 여는 중" error={error} inline />}
          renderItem={({ item }) => (
            <View style={styles.row}>
              {item.dir
                ? (
                    <Pressable style={styles.body} onPress={() => setDir(join(item.name))} onLongPress={() => entryMenu(item)}>
                      <Text style={styles.icon}>▸</Text><Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                    </Pressable>
                  )
                : (
                    <Link href={{ pathname: '/file', params: { host, space, path: join(item.name) } }} asChild>
                      <Pressable style={styles.body} onLongPress={() => entryMenu(item)}>
                        <Text style={styles.icon}> </Text><Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                      </Pressable>
                    </Link>
                  )}
              <Pressable style={styles.more} onPress={() => entryMenu(item)} hitSlop={6} accessibilityLabel="파일 메뉴"><Text style={styles.moreText}>⋯</Text></Pressable>
            </View>
          )}
        />
      </View>
      <Menu title={menu?.title} items={menu?.items ?? null} onClose={() => setMenu(null)} />
      <Prompt request={prompt} onClose={() => setPrompt(null)} />
    </>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 12, gap: 2 },
  actions: { flexDirection: 'row', gap: 6 },
  action: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: color.bar },
  actionText: { fontSize: 14, color: color.text },
  crumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  crumb: { fontSize: 14, color: color.muted },
  here: { color: color.text, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 8, backgroundColor: color.bar },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, paddingHorizontal: 10 },
  icon: { width: 12, fontSize: 13, color: color.muted },
  name: { flex: 1, fontSize: 15, color: color.text },
  more: { alignSelf: 'stretch', justifyContent: 'center', paddingHorizontal: 12 },
  moreText: { fontSize: 16, color: color.muted },
  muted: { padding: 16, color: color.muted, textAlign: 'center' },
  error: { color: color.error },
})
