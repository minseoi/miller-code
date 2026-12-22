// 세션 화면: 작업보드와 터미널을 위쪽 탭으로 오간다. 보드는 상태별로 카드를 세로로 늘어놓는다.
import { Link, Stack, router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Pressable, SectionList, StyleSheet, Text, TextInput, View } from 'react-native'
import { TerminalPane } from '../../components/terminal-pane'
import { type Card, STATUSES, cardNumber, useRemote } from '../../remote'
import { type Colors, useStyles } from '../../theme'

// 데스크톱 보드 검색과 같은 범위: 번호, 제목, 본문, 질문, 답, 결과, 단계
const matches = (card: Card, query: string) =>
  !query || [cardNumber(card), card.title, card.body, card.question, card.answer, card.result, ...(card.steps ?? []).map((s) => s.text)]
    .some((t) => t?.toLowerCase().includes(query))

export default function SessionScreen() {
  const styles = useStyles(makeStyles)
  const { session, title, mode, space } = useLocalSearchParams<{ session: string; title?: string; mode?: string; space?: string }>()
  const terminal = mode === 'terminal'
  return (
    <>
      <Stack.Screen options={{ title: title ?? '세션' }} />
      <View style={styles.modes} accessibilityRole="tablist">
        {([['board', '보드'], ['terminal', '터미널']] as const).map(([value, label]) => {
          const on = (value === 'terminal') === terminal
          return (
            <Pressable key={value} style={[styles.mode, on && styles.modeOn]} onPress={() => router.setParams({ mode: value })} accessibilityRole="tab" accessibilityState={{ selected: on }}>
              <Text style={[styles.modeText, on && styles.modeTextOn]}>{label}</Text>
            </Pressable>
          )
        })}
      </View>
      {terminal ? <TerminalPane session={session} space={space} /> : <Board session={session} />}
    </>
  )
}

function Board({ session }: { session: string }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { data, error } = useRemote<Card[]>('board', session)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const sections = STATUSES.map(([status, label]) => ({ status, label, data: (data ?? []).filter((c) => c.status === status && matches(c, q)) }))

  return (
    <>
      <SectionList
        sections={sections}
        keyExtractor={(c) => c.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={
          <>
            <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder="카드 검색" placeholderTextColor={color.muted} autoCorrect={false} autoCapitalize="none" />
            {!!error && <Text style={styles.muted}>{error}</Text>}
          </>
        }
        renderSectionHeader={({ section }) => (
          <Text style={[styles.heading, section.status === 'needs_decision' && { color: color.accent }]}>
            {section.label} <Text style={styles.count}>{section.data.length}</Text>
          </Text>
        )}
        renderItem={({ item }) => <CardRow session={session} card={item} />}
      />
    </>
  )
}

function CardRow({ session, card }: { session: string; card: Card }) {
  const styles = useStyles(makeStyles)
  const steps = card.steps ?? []
  const note = card.status === 'needs_decision' ? card.question : steps.length ? `${steps.filter((s) => s.done).length}/${steps.length}` : ''
  return (
    <Link href={{ pathname: '/[session]/[card]', params: { session, card: card.id } }} asChild>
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
  modes: { flexDirection: 'row', gap: 4, margin: 12, marginBottom: 0, padding: 3, borderRadius: 9, backgroundColor: color.bar },
  mode: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 7 },
  modeOn: { backgroundColor: color.raised },
  modeText: { fontSize: 14, color: color.muted },
  modeTextOn: { color: color.text, fontWeight: '600' },
  search: { height: 38, marginBottom: 4, paddingHorizontal: 10, fontSize: 15, color: color.text, backgroundColor: color.bar, borderWidth: 1, borderColor: color.line, borderRadius: 8 },
  heading: { marginTop: 14, marginBottom: 2, fontSize: 14, fontWeight: '600', color: color.text },
  count: { fontWeight: '400', color: color.muted },
  card: { padding: 12, gap: 4, borderRadius: 8, backgroundColor: color.raised },
  unread: { borderWidth: 1, borderColor: color.done },
  title: { fontSize: 15, color: color.text },
  muted: { fontSize: 13, color: color.muted },
})
