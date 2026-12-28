// 카드 상세: 결정에 답하기, 추가 작업·요청 보충 보내기, 작업 취소, 읽음 표시. 상태는 Claude만 바꾼다.
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { type Card, type Question, STATUSES, call, cardNumber, cardQuestions, useRemote } from '../../remote'
import { Loading } from '../../components/loading'
import { Markdown } from '../../components/markdown'
import { type Colors, useStyles } from '../../theme'

export default function CardDetail() {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const { host, space, session, card: id } = useLocalSearchParams<{ host: string; space: string; session: string; card: string }>()
  const router = useRouter()
  const { data, error: loadError, reload } = useRemote<Card[]>(host, 'board:load', space, session)
  const [error, setError] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const card = data?.find((c) => c.id === id)
  if (!data) return <><Stack.Screen options={{ title: '' }} /><Loading host={host} label="카드 여는 중" error={loadError} /></>
  if (!card) return <><Stack.Screen options={{ title: '' }} /><Text style={[styles.text, { padding: 24, textAlign: 'center' }]}>카드가 없습니다. 취소됐을 수 있습니다.</Text></>

  const run = (promise: Promise<unknown>) => promise.then(() => { setError(''); reload() }, (err: Error) => setError(err.message))
  const questions = cardQuestions(card)
  const deciding = card.status === 'needs_decision' && !!card.question
  const open = (target: string) => router.push({ pathname: '/[session]/[card]', params: { host, space, session, card: target } })

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: cardNumber(card) }} />
      <Text style={styles.title}>{card.title}</Text>
      {/* 상태는 Claude만 바꾼다. 여기서는 보여 주기만 한다. */}
      <View style={styles.chips}>
        <View style={[styles.chip, styles.chipOn]}>
          <Text style={[styles.chipText, { color: color.onAccent }]}>{STATUSES.find(([status]) => status === card.status)?.[1]}</Text>
        </View>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}

      {!!card.parent && <Section title="이어 받은 작업"><CardLinks ids={[card.parent]} cards={data!} onOpen={open} /></Section>}
      {!!card.body && <Section title="요청 내용"><Text style={styles.text} selectable>{card.body}</Text></Section>}
      {!!card.plan && card.status !== 'done' && <Section title="작업 계획"><Text style={styles.text} selectable>{card.plan}</Text></Section>}
      {!!card.additions?.length && <Section title="보충한 내용">{card.additions.map((a, i) => <Text key={i} style={styles.text} selectable>{a}</Text>)}</Section>}
      {deciding && (
        <Section title="결정할 것">
          <AnswerForm key={card.question} questions={questions} onSend={(picks, texts) => call(host, 'board:answer', space, session, card.id, picks, texts)} />
        </Section>
      )}
      {!!card.question && !deciding && <Section title="결정할 것"><Text style={styles.text}>{card.question}</Text></Section>}
      {!!card.answer && <Section title="결정한 내용"><Text style={styles.text} selectable>{card.answer}</Text></Section>}
      {!!card.result && <Section title="결과"><Markdown text={card.result} /></Section>}
      {!!card.followUps?.length && <Section title="이어진 작업"><CardLinks ids={card.followUps} cards={data!} onOpen={open} /></Section>}
      {card.status === 'done' && (
        <Section title="추가 작업">
          <FollowUpForm key={card.id} placeholder="이 작업에 이어서 할 일" label="추가 작업" onSend={(text) => call(host, 'board:follow-up', space, session, card.id, text).then(reload)} />
        </Section>
      )}
      {(card.status === 'waiting' || card.status === 'working') && (
        <Section title="요청 보충">
          <FollowUpForm key={card.id} placeholder="이 작업에 더할 내용" label="보충하기" onSend={(text) => call(host, 'board:add-request', space, session, card.id, text).then(reload)} />
        </Section>
      )}
      {card.status !== 'done' && (
        <Pressable
          style={[styles.cancel, cancelling && { opacity: 0.5 }]}
          disabled={cancelling}
          onPress={() => {
            // 웹앱에서는 Alert가 안 뜬다. confirm으로 묻는다.
            if (!globalThis.confirm?.(`${cardNumber(card)} 작업을 취소하고 카드를 지울까요?`)) return
            setCancelling(true)
            call(host, 'board:cancel', space, session, card.id).then(() => router.back(), (err: Error) => { setCancelling(false); setError(err.message) })
          }}
        >
          <Text style={styles.cancelText}>{cancelling ? '취소하는 중…' : '작업 취소'}</Text>
        </Pressable>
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

// 카드에 이어서 보내는 글: 완료 카드의 추가 작업(훅이 이어진 새 카드를 만든다), 진행 중 카드의 요청 보충(그 카드에 덧붙인다).
function FollowUpForm({ placeholder, label, onSend }: { placeholder: string; label: string; onSend: (text: string) => Promise<unknown> }) {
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
        placeholder={placeholder}
        placeholderTextColor={color.muted}
        multiline
        editable={!sending}
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Pressable style={[styles.primary, !text.trim() && { opacity: 0.4 }]} disabled={!text.trim() || sending} onPress={send}>
        <Text style={styles.primaryText}>{sending ? '보내는 중…' : label}</Text>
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
  section: { gap: 10, marginTop: 6 },
  // 요청·결과 같은 칸 제목은 본문과 확실히 갈리게: 굵게, 왼쪽에 강조색 막대
  heading: { fontSize: 15, fontWeight: '700', color: color.text, paddingLeft: 9, borderLeftWidth: 3, borderLeftColor: color.accent, lineHeight: 20 },
  text: { fontSize: 15, lineHeight: 22, color: color.text },
  muted: { fontSize: 14, color: color.muted },
  option: { padding: 12, borderRadius: 8, borderWidth: 1, borderColor: color.line, backgroundColor: color.bar },
  optionOn: { borderColor: color.accent },
  input: { minHeight: 44, padding: 10, fontSize: 15, color: color.text, borderRadius: 8, borderWidth: 1, borderColor: color.line, backgroundColor: color.bar },
  primary: { alignItems: 'center', padding: 13, borderRadius: 8, backgroundColor: color.accent },
  primaryText: { fontSize: 15, fontWeight: '600', color: color.onAccent },
  cancel: { alignItems: 'center', padding: 13, borderRadius: 8, borderWidth: 1, borderColor: color.error, marginTop: 8 },
  cancelText: { fontSize: 15, fontWeight: '600', color: color.error },
  error: { color: color.error },
})
