// 카드 상세: 상태 옮기기, 결정에 답하기, 추가 작업 보내기, 읽음 표시
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { type Card, type Question, STATUSES, call, cardNumber, cardQuestions, useRemote } from '../../remote'
import { Markdown } from '../../components/markdown'
import { type Colors, useStyles } from '../../theme'

export default function CardDetail() {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { host, space, session, card: id } = useLocalSearchParams<{ host: string; space: string; session: string; card: string }>()
  const router = useRouter()
  const { data, reload } = useRemote<Card[]>(host, 'board:load', space, session)
  const [error, setError] = useState('')
  const card = data?.find((c) => c.id === id)
  if (!card) return <Stack.Screen options={{ title: '' }} />

  const run = (promise: Promise<unknown>) => promise.then(() => { setError(''); reload() }, (err: Error) => setError(err.message))
  const questions = cardQuestions(card)
  const deciding = card.status === 'needs_decision' && !!card.question
  const open = (target: string) => router.push({ pathname: '/[session]/[card]', params: { host, space, session, card: target } })

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: cardNumber(card) }} />
      <Text style={styles.title}>{card.title}</Text>
      <View style={styles.chips}>
        {STATUSES.map(([status, label]) => (
          <Pressable key={status} style={[styles.chip, card.status === status && styles.chipOn]} onPress={() => run(call(host, 'board:move', space, session, card.id, status, null))}>
            <Text style={[styles.chipText, card.status === status && { color: color.onAccent }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}

      {!!card.parent && <Section title="이어 받은 작업"><CardLinks ids={[card.parent]} cards={data!} onOpen={open} /></Section>}
      {!!card.body && <Section title="요청 내용"><Text style={styles.text} selectable>{card.body}</Text></Section>}
      {deciding && (
        <Section title="결정할 것">
          <AnswerForm key={card.question} questions={questions} onSend={(picks, texts) => call(host, 'board:answer', space, session, card.id, picks, texts)} />
        </Section>
      )}
      {!!card.question && !deciding && <Section title="결정할 것"><Text style={styles.text}>{card.question}</Text></Section>}
      {!!card.answer && <Section title="결정한 내용"><Text style={styles.text} selectable>{card.answer}</Text></Section>}
      {!!card.result && <Section title="결과"><Markdown text={card.result} /></Section>}
      {!!card.steps?.length && (
        <Section title="할 일">
          {card.steps.map((s, i) => <Text key={i} style={[styles.text, s.done && styles.doneStep]}>{s.done ? '✓ ' : '○ '}{s.text}</Text>)}
        </Section>
      )}
      {!!card.followUps?.length && <Section title="이어진 작업"><CardLinks ids={card.followUps} cards={data!} onOpen={open} /></Section>}
      {card.status === 'done' && (
        <Section title="추가 작업">
          <FollowUpForm key={card.id} onSend={(text) => call(host, 'board:follow-up', space, session, card.id, text).then(reload)} />
        </Section>
      )}
      {card.status === 'done' && !card.read && (
        <Pressable style={styles.primary} onPress={() => run(call(host, 'board:read', space, session, card.id).then(() => router.back()))}>
          <Text style={styles.primaryText}>읽었어요</Text>
        </Pressable>
      )}
    </ScrollView>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.section}>
      <Text style={styles.heading}>{title}</Text>
      {children}
    </View>
  )
}

function CardLinks({ ids, cards, onOpen }: { ids: string[]; cards: Card[]; onOpen: (id: string) => void }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={{ gap: 6 }}>
      {ids.map((id) => {
        const target = cards.find((c) => c.id === id)
        return (
          <Pressable key={id} disabled={!target} style={styles.option} onPress={() => onOpen(id)}>
            <Text style={styles.text} numberOfLines={2}><Text style={styles.muted}>#{id.slice(1)} </Text>{target?.title ?? '(지워진 카드)'}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

// 완료 카드에 이어서 할 일을 보낸다. 훅이 원래 카드와 이어진 새 카드를 만든다.
function FollowUpForm({ onSend }: { onSend: (text: string) => Promise<unknown> }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const send = () => {
    setSending(true)
    setError('')
    onSend(text).then(() => { setText(''); setSending(false) }, (err: Error) => { setSending(false); setError(err.message) })
  }
  return (
    <View style={{ gap: 8 }}>
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={setText}
        placeholder="이 작업에 이어서 할 일"
        placeholderTextColor={color.muted}
        multiline
        editable={!sending}
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Pressable style={[styles.primary, !text.trim() && { opacity: 0.4 }]} disabled={!text.trim() || sending} onPress={send}>
        <Text style={styles.primaryText}>{sending ? '보내는 중…' : '추가 작업'}</Text>
      </Pressable>
    </View>
  )
}

// 데스크톱 상세 창의 답하기와 같다. 선택지 하나만 고르는 질문 하나면 누르는 즉시 보낸다.
function AnswerForm({ questions, onSend }: { questions: Question[]; onSend: (picks: number[][], texts: string[]) => Promise<unknown> }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const [picks, setPicks] = useState<number[][]>(() => questions.map(() => []))
  const [texts, setTexts] = useState<string[]>(() => questions.map(() => ''))
  const [state, setState] = useState<'' | 'sending' | 'sent'>('')
  const [error, setError] = useState('')
  const instant = questions.length === 1 && !questions[0].multi
  const complete = questions.every((_, i) => picks[i].length || texts[i].trim())

  const send = (p = picks, t = texts) => {
    setState('sending')
    setError('')
    onSend(p, t).then(() => setState('sent'), (err: Error) => { setState(''); setError(err.message) })
  }
  const pick = (q: number, n: number) => {
    const next = picks.map((list, i) => (i !== q ? list : questions[q].multi ? (list.includes(n) ? list.filter((x) => x !== n) : [...list, n]) : [n]))
    setPicks(next)
    if (instant) send(next, texts)
  }
  if (state === 'sent') return <Text style={styles.muted}>답을 보냈습니다.</Text>

  return (
    <View style={{ gap: 14 }}>
      {questions.map((q, i) => (
        <View key={i} style={{ gap: 8 }}>
          <Text style={styles.text}>{q.question}</Text>
          {q.options.map((option, n) => (
            <Pressable key={n} disabled={state === 'sending'} style={[styles.option, picks[i].includes(n) && styles.optionOn]} onPress={() => pick(i, n)}>
              <Text style={styles.text}>{q.multi ? (picks[i].includes(n) ? '☑ ' : '☐ ') : ''}{option}</Text>
            </Pressable>
          ))}
          <TextInput
            style={styles.input}
            value={texts[i]}
            onChangeText={(value) => setTexts(texts.map((t, j) => (j === i ? value : t)))}
            placeholder="직접 입력"
            placeholderTextColor={color.muted}
            multiline
            editable={state !== 'sending'}
          />
        </View>
      ))}
      {!!error && <Text style={styles.error}>{error}</Text>}
      {(!instant || texts[0].trim()) && (
        <Pressable style={[styles.primary, !complete && { opacity: 0.4 }]} disabled={!complete || state === 'sending'} onPress={() => send()}>
          <Text style={styles.primaryText}>{state === 'sending' ? '보내는 중…' : '답 보내기'}</Text>
        </Pressable>
      )}
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 16, gap: 16, paddingBottom: 48 },
  title: { fontSize: 19, fontWeight: '600', color: color.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: color.raised },
  chipOn: { backgroundColor: color.accent },
  chipText: { fontSize: 13, color: color.text },
  section: { gap: 8 },
  heading: { fontSize: 13, fontWeight: '600', color: color.muted },
  text: { fontSize: 15, lineHeight: 22, color: color.text },
  muted: { fontSize: 14, color: color.muted },
  doneStep: { color: color.muted, textDecorationLine: 'line-through' },
  option: { padding: 12, borderRadius: 8, borderWidth: 1, borderColor: color.line, backgroundColor: color.bar },
  optionOn: { borderColor: color.accent },
  input: { minHeight: 44, padding: 10, fontSize: 15, color: color.text, borderRadius: 8, borderWidth: 1, borderColor: color.line, backgroundColor: color.bar },
  primary: { alignItems: 'center', padding: 13, borderRadius: 8, backgroundColor: color.accent },
  primaryText: { fontSize: 15, fontWeight: '600', color: color.onAccent },
  error: { color: color.error },
})
