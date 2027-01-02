// 카드 상세: 결정에 답하기, 추가 작업·요청 보충 보내기, 작업 취소, 읽음 표시. 상태는 Claude만 바꾼다.
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { type Card, type Question, STATUSES, call, cardNumber, cardQuestions, useRemote, refreshHosts } from '../../remote'
import { PullRefresh } from '../../components/pull-refresh'
import { type StatusKind, StatusLabel } from '../../components/list'
import { Loading } from '../../components/loading'
import { Markdown } from '../../components/markdown'
import { Menu } from '../../components/sheet'
import { centerOnFocus, useKeyboardCover } from '../../components/keyboard'
import { type Colors, font, radius, size, useStyles } from '../../theme'
import { bottomInset } from '../../safe-area'
import { useUpOptions } from '../../components/up'

export default function CardDetail() {
  const styles = useStyles(makeStyles)
  const { host, space, session, card: id } = useLocalSearchParams<{ host: string; space: string; session: string; card: string }>()
  const up = useUpOptions({ pathname: '/[session]', params: { host, space, session } })
  const router = useRouter()
  const { data, error: loadError, reload, change } = useRemote<Card[]>(host, 'board:load', space, session)
  const [error, setError] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [asking, setAsking] = useState(false)
  const keyboard = useKeyboardCover() // 키보드가 뜨면 그만큼 아래 여백을 둬 맨 아래 입력칸도 가운데로 올라오게 한다
  const card = data?.find((c) => c.id === id)
  if (!data) return <><Stack.Screen options={{ title: '', ...up }} /><Loading host={host} label="카드 여는 중" quiet error={loadError} /></>
  if (!card) return <><Stack.Screen options={{ title: '', ...up }} /><Text style={[styles.text, { padding: 24, textAlign: 'center' }]}>카드가 없습니다. 취소됐을 수 있습니다.</Text></>

  const questions = cardQuestions(card)
  const deciding = card.status === 'needs_decision' && !!card.question
  const open = (target: string) => router.push({ pathname: '/[session]/[card]', params: { host, space, session, card: target } })

  return (
    <PullRefresh onRefresh={() => refreshHosts([host])} contentContainerStyle={[styles.page, keyboard > 0 && { paddingBottom: keyboard + 48 }]}>
      <Stack.Screen options={{ title: cardNumber(card), ...up }} />
      <Text style={styles.title}>{card.title}</Text>
      {/* 상태는 Claude만 바꾼다. 여기서는 보여 주기만 한다. */}
      <View style={styles.chips}>
        <StatusLabel kind={STATUS_KIND[card.status] ?? 'plain'}>{STATUSES.find(([status]) => status === card.status)?.[1]}</StatusLabel>
      </View>
      {!!error && <Text style={styles.error}>{error}</Text>}

      {!!card.parent && <Section title="이어 받은 작업"><CardLinks ids={[card.parent]} cards={data!} onOpen={open} /></Section>}
      {/* 나중에 보충한 내용은 원래 요청 아래에 이어 붙여 하나의 요청으로 보인다 */}
      {(!!card.body || !!card.additions?.length) && (
        <Section title="요청 내용">
          {!!card.body && <Text style={styles.text} selectable>{card.body}</Text>}
          {card.additions?.map((a, i) => (
            <View key={i} style={[styles.addition, !card.body && i === 0 && { borderTopWidth: 0, paddingTop: 0, marginTop: 0 }]}>
              <Text style={styles.additionLabel}>보충</Text>
              <Text style={styles.text} selectable>{a}</Text>
            </View>
          ))}
        </Section>
      )}
      {!!card.plan && card.status !== 'done' && <Section title="작업 계획"><Text style={styles.text} selectable>{card.plan}</Text></Section>}
      {!!card.context && (card.status === 'needs_decision' || !!card.question) && <Section title="결정에 필요한 정보"><Markdown text={card.context} /></Section>}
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
          // 시스템 확인창 대신 앱의 확인 창으로 묻는다.
          onPress={() => setAsking(true)}
        >
          <Text style={styles.cancelText}>{cancelling ? '취소하는 중…' : '작업 취소'}</Text>
        </Pressable>
      )}
      <Menu
        title={`${cardNumber(card)} 작업을 취소하고 카드를 지울까요?`}
        items={asking ? [{ label: '작업 취소', danger: true, onPress: () => {
          setCancelling(true)
          call(host, 'board:cancel', space, session, card.id).then(() => router.back(), (err: Error) => { setCancelling(false); setError(err.message) })
        } }] : null}
        onClose={() => setAsking(false)}
        cancelLabel="계속하기"
      />
      {card.status === 'done' && !card.read && (
        <Pressable style={styles.primary} onPress={() => {
          // 누르자마자 읽음으로 보이게 한다. 실패하면 다시 읽어 되돌린다.
          change((cards) => cards.map((c) => (c.id === card.id ? { ...c, read: true } : c)))
          call(host, 'board:read', space, session, card.id).then(() => setError(''), (err: Error) => { setError(err.message); reload() })
        }}>
          <Text style={styles.primaryText}>읽었어요</Text>
        </Pressable>
      )}
    </PullRefresh>
  )
}

const STATUS_KIND: Record<string, StatusKind> = { needs_decision: 'decision', done: 'done', working: 'working' }

// 칸: 제목 아래 흰 묶음(모서리 16)에 내용을 담는다.
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.section}>
      <Text style={styles.heading}>{title}</Text>
      <View style={styles.box}>{children}</View>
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
        onFocus={centerOnFocus}
        editable={!sending}
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Pressable style={[styles.primary, !text.trim() && styles.off]} disabled={!text.trim() || sending} onPress={send}>
        <Text style={[styles.primaryText, !text.trim() && styles.offText]}>{sending ? '보내는 중…' : label}</Text>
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
              {!!q.details?.[n] && <Text style={styles.detail}>{q.details[n]}</Text>}
            </Pressable>
          ))}
          <TextInput
            style={styles.input}
            value={texts[i]}
            onChangeText={(value) => setTexts(texts.map((t, j) => (j === i ? value : t)))}
            placeholder="직접 입력"
            placeholderTextColor={color.muted}
            multiline
            onFocus={centerOnFocus}
            editable={state !== 'sending'}
          />
        </View>
      ))}
      {!!error && <Text style={styles.error}>{error}</Text>}
      {(!instant || !!texts[0].trim()) && (
        <Pressable style={[styles.primary, !complete && styles.off]} disabled={!complete || state === 'sending'} onPress={() => send()}>
          <Text style={styles.primaryText}>{state === 'sending' ? '보내는 중…' : '답 보내기'}</Text>
        </Pressable>
      )}
    </View>
  )
}

// 웹에서 한국어가 단어 가운데서 줄이 바뀌지 않게 한다('버튼 만 / 들어줘')
const KEEP = Platform.OS === 'web' ? ({ wordBreak: 'keep-all' } as object) : null

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 16, gap: 14, paddingBottom: bottomInset(48) },
  title: { fontSize: font.title, lineHeight: 29, fontWeight: '600', letterSpacing: -0.2, color: color.text, ...KEEP },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: -4 },
  section: { gap: 8, marginTop: 8 },
  // 칸 제목은 굵기와 크기로만 본문과 가른다
  heading: { fontSize: font.heading, fontWeight: '600', color: color.text, lineHeight: 22 },
  box: { gap: 8, paddingVertical: 12, paddingHorizontal: 16, borderRadius: radius.lg, backgroundColor: color.card },
  text: { fontSize: font.body, lineHeight: 24, color: color.text, ...KEEP },
  addition: { marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
  additionLabel: { marginBottom: 2, fontSize: 12, fontWeight: '600', color: color.muted },
  muted: { fontSize: font.meta, color: color.muted },
  option: { minHeight: size.lg, justifyContent: 'center', paddingHorizontal: 15, paddingVertical: 9, borderRadius: radius.md, borderWidth: 1, borderColor: 'transparent', backgroundColor: color.fill },
  detail: { marginTop: 3, fontSize: 13, lineHeight: 18, color: color.muted },
  optionOn: { borderColor: color.accent, backgroundColor: color.accentSoft },
  input: { minHeight: size.lg, paddingHorizontal: 16, paddingVertical: 11, fontSize: font.body, lineHeight: 22, color: color.text, borderRadius: radius.md, backgroundColor: color.fill },
  primary: { height: size.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: color.accent },
  primaryText: { fontSize: font.body, fontWeight: '600', color: color.onAccent },
  off: { backgroundColor: color.fill },
  offText: { color: color.gutter },
  cancel: { height: size.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: color.card, marginTop: 8 },
  cancelText: { fontSize: font.body, fontWeight: '600', color: color.error },
  error: { color: color.error },
})
