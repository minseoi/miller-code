// 세션의 칸반보드와 카드 상세 창. 상세 창에서 Claude의 질문에 답한다.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { api, type Card, type Session } from '../api'
import { activate, activeId, floatOpen, openFloat, tabs } from '../workspace'
import { STATUSES, cardMatches, cardNumber, cardQuestions, type Status } from '../../../shared/board'
import { getState, openBoard, refreshSessions, useStore } from './store'
import { ask } from '../dialogs'

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const focusCard = (id: string | null) => (id ? document.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)?.focus() : undefined)

// 이 세션이 열려 있는 탭이 있으면 그 탭으로 바꾸고, 바로 입력할 수 있게 터미널에 포커스를 둔다.
export function showBoard(session: Pick<Session, 'id' | 'title'>) {
  flushSync(() => openBoard({ id: session.id, title: session.title }))
  const open = [...tabs].filter(([, t]) => t.session === session.id).map(([id]) => id)
  if (!open.length) return document.getElementById('back')?.focus()
  const active = activeId()
  const id = active !== null && open.includes(active) ? active : open[0]
  if (tabs.get(id)!.area === 'float' && !floatOpen()) openFloat()
  activate(id)
}

// Claude가 카드를 바꾸면 화면도 따라간다. 한 번 바뀔 때 알림이 여러 번 온다.
let reload = () => {}
let sessionsTimer: ReturnType<typeof setTimeout>
api.onBoardsChanged(() => {
  reload()
  clearTimeout(sessionsTimer)
  sessionsTimer = setTimeout(refreshSessions, 200)
})

let lastSearch = { session: '', query: '' } // 같은 보드로 돌아오면 검색어를 남겨 둔다

export function Board({ board }: { board: { id: string; title: string } }) {
  const { sessions } = useStore()
  const title = sessions.find((s) => s.id === board.id)?.title ?? board.title
  const [cards, setCards] = useState<Card[]>([]) // 배열은 오래된 것부터, 칸에는 거꾸로 보여 최근 카드가 위
  const [query, setQuery] = useState(lastSearch.session === board.id ? lastSearch.query : '')
  const [detail, setDetail] = useState<string | null>(null)
  const latest = useRef(cards)
  latest.current = cards
  lastSearch = { session: board.id, query }

  const load = async () => {
    const loaded = await api.loadBoard(board.id)
    if (getState().board?.id !== board.id || JSON.stringify(loaded) === JSON.stringify(latest.current)) return
    const focused = (document.activeElement as HTMLElement | null)?.dataset.card ?? null
    flushSync(() => setCards(loaded))
    focusCard(focused)
  }
  useEffect(() => {
    reload = load
    load()
    return () => { reload = () => {} }
  }, [])

  // 마우스 뒤로 가기 버튼(버튼 3): 카드 상세 창이 떠 있으면 닫고, 아니면 ← 처럼 세션 목록으로 돌아간다.
  // 창 어디서 눌러도 된다(터미널 위 포함). 다른 확인창이 떠 있으면 건드리지 않는다.
  useEffect(() => {
    const block = (e: MouseEvent) => { if (e.button === 3) e.preventDefault() }
    const back = (e: MouseEvent) => {
      if (e.button !== 3) return
      e.preventDefault()
      const open = document.querySelector<HTMLDialogElement>('dialog[open]')
      if (open?.id === 'detail') open.close()
      else if (!open) { openBoard(null); refreshSessions() }
    }
    window.addEventListener('mousedown', block, true)
    window.addEventListener('mouseup', back, true)
    return () => { window.removeEventListener('mousedown', block, true); window.removeEventListener('mouseup', back, true) }
  }, [])

  // 카드 상태는 Claude만 바꾼다. 화면은 읽기 전용이다.
  const [hideRead, setHideRead] = useState(() => localStorage.getItem('board-hide-read') === '1')
  const toggleHideRead = () => setHideRead((on) => { localStorage.setItem('board-hide-read', on ? '0' : '1'); return !on })
  const columnCards = (status: Status) => cards.filter((c) => c.status === status && !(hideRead && c.status === 'done' && c.read) && cardMatches(c, query.trim().toLowerCase())).reverse()
  const unread = cards.filter((c) => c.status === 'done' && !c.read).length

  return (
    <section id="board-view">
      <div className="board-head">
        <button id="back" className="icon" aria-label="세션 목록으로 돌아가기" title="뒤로" onClick={() => { openBoard(null); refreshSessions() }}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3 5 8l5 5" /></svg></button>
        <h2 id="board-title" title={title}>{title}</h2>
      </div>
      <input id="board-search" type="search" placeholder="카드 검색" aria-label="카드 검색" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
      <div id="board">
        {STATUSES.map(([status, label]) => {
          const own = columnCards(status)
          return (
            <section key={status} className="column" data-status={status}>
              <h3>
                {label}<span className="count">{own.length}</span>
                {status === 'done' && (
                  <span className="column-actions">
                    <button className={hideRead ? 'on' : undefined} aria-pressed={hideRead} title="읽은 카드를 숨기거나 다시 보인다" onClick={toggleHideRead}>읽은 카드 숨기기</button>
                    <button disabled={!unread} title="완료된 카드를 모두 읽음으로 표시한다" onClick={() => api.readAll(board.id).then(load, console.error)}>모두 읽음</button>
                  </span>
                )}
              </h3>
              <div className="cards">
                {own.map((card) => {
                  const note = card.status === 'needs_decision' ? card.question : card.status === 'working' ? card.plan?.split('\n')[0] : ''
                  return (
                    <button
                      key={card.id}
                      className={['card', card.status === 'done' && !card.read && 'unread'].filter(Boolean).join(' ')}
                      data-card={card.id}
                      title={card.status === 'done' && !card.read ? '안 읽음' : undefined}
                      onClick={() => setDetail(card.id)}
                    >
                      <span className="card-number">{cardNumber(card)}</span>{card.title}
                      {card.status === 'done' && !card.read && <span className="sr-only">, 안 읽음</span>}
                      {note && <small>{note}</small>}
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
      {createPortal(
        <Detail
          card={cards.find((c) => c.id === detail) ?? null}
          open={detail !== null}
          session={board.id}
          onRead={() => {
            // 누르자마자 읽음으로 보이게 하고 창을 닫는다. 파일에 적는 것은 뒤에서 한다.
            const id = detail!
            setCards((list) => list.map((c) => (c.id === id ? { ...c, read: true } : c)))
            api.markRead(board.id, id).finally(load)
          }}
          onClose={() => { focusCard(detail); setDetail(null) }}
          onOpen={setDetail}
          cards={cards}
        />,
        document.body,
      )}
    </section>
  )
}

declare const MillerCodeEditor: { renderMarkdown: (parent: HTMLElement, text: string) => () => void }

export function Markdown({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => MillerCodeEditor.renderMarkdown(box.current!, text), [text])
  return <div className="rich result" ref={box} />
}

function Detail({ card, open, session, onRead, onClose, onOpen, cards }: {
  card: Card | null
  open: boolean
  session: string
  onRead: () => void
  onClose: () => void
  onOpen: (id: string) => void
  cards: Card[]
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const d = dialog.current!
    if (open && card && !d.open) d.showModal()
    if (d.open && (!open || !card)) d.close()
  })
  const deciding = card?.status === 'needs_decision'
  return (
    <dialog id="detail" aria-labelledby="detail-title" ref={dialog} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close() }}>
      <button id="detail-close" className="icon" aria-label="상세 창 닫기" title="닫기" onClick={() => dialog.current!.close()}>×</button>
      {card && (
        <article>
          <h1 id="detail-title"><span className="card-number">{cardNumber(card)}</span>{card.title}</h1>
          <div className="property">
            <span className="property-name">상태</span>
            <span id="detail-status" className="status-label" data-status={card.status}>{STATUSES.find(([status]) => status === card.status)?.[1]}</span>
          </div>
          <hr />
          <div id="detail-body">
            {/* 나중에 보충한 내용은 원래 요청 아래에 이어 붙여 하나의 요청으로 보인다 */}
            {(card.body || !!card.additions?.length) && (
              <>
                <h2>요청 내용</h2>
                <div className="request">
                  {card.body && <p>{card.body}</p>}
                  {card.additions?.map((a, i) => <p key={i} className="addition"><span className="addition-label">보충</span>{a}</p>)}
                </div>
              </>
            )}
            {card.plan && card.status !== 'done' && <><h2>작업 계획</h2><p className="request">{card.plan}</p></>}
            {card.question && (
              <>
                <h2>결정할 것</h2>
                {card.context && <Markdown text={card.context} />}
                {!(deciding && (card.questions?.length ?? 0) > 1) && <p className="question">{card.question}</p>}
                {deciding
                  ? <Answer key={`${session}/${card.id}/${card.question}`} id={`${session}/${card.id}/${card.question}`} session={session} card={card} />
                  : <ul>{(card.options ?? []).map((o, i) => <li key={i}>{o}{card.details?.[i] && <span className="option-detail"> — {card.details[i]}</span>}</li>)}</ul>}
              </>
            )}
            {card.parent && <><h2>이어 받은 작업</h2><CardLinks ids={[card.parent]} cards={cards} onOpen={onOpen} /></>}
            {card.answer && <><h2>결정한 내용</h2><p>{card.answer}</p></>}
            {card.result && <><h2>결과</h2><Markdown text={card.result} /></>}
            {!!card.followUps?.length && <><h2>이어진 작업</h2><CardLinks ids={card.followUps} cards={cards} onOpen={onOpen} /></>}
            {card.status === 'done' && <SendBox key={`follow/${session}/${card.id}`} id={`follow/${session}/${card.id}`} title="추가 작업" placeholder="이 작업에 이어서 할 일" label="추가 작업" send={(text) => api.followUp(session, card.id, text)} />}
            {(card.status === 'waiting' || card.status === 'working') && <SendBox key={`more/${session}/${card.id}`} id={`more/${session}/${card.id}`} title="요청 보충" placeholder="이 작업에 더할 내용" label="보충하기" send={(text) => api.addRequest(session, card.id, text)} />}
            {card.status !== 'done' && <Cancel session={session} card={card} onDone={() => dialog.current!.close()} />}
          </div>
          <button id="mark-read" className="primary" hidden={card.status !== 'done' || !!card.read} onClick={() => { onRead(); dialog.current!.close() }}>읽었어요</button>
        </article>
      )}
    </dialog>
  )
}

function CardLinks({ ids, cards, onOpen }: { ids: string[]; cards: Card[]; onOpen: (id: string) => void }) {
  return (
    <ul className="card-links">
      {ids.map((id) => {
        const target = cards.find((c) => c.id === id)
        return <li key={id}><button onClick={() => onOpen(id)} disabled={!target}><span className="card-number">#{id.slice(1)}</span>{target?.title ?? '(지워진 카드)'}</button></li>
      })}
    </ul>
  )
}

// 작업을 취소하면 카드도 지운다. Claude가 하던 일이면 끊는다.
function Cancel({ session, card, onDone }: { session: string; card: Card; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = async () => {
    if (!await ask(`${cardNumber(card)} 작업을 취소할까요?`, `카드를 지웁니다.${card.status === 'waiting' ? '' : ' 하던 일은 Esc로 끊습니다.'}`, '작업 취소')) return
    setBusy(true)
    setError('')
    try {
      await api.cancelCard(session, card.id)
      onDone()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  return (
    <div className="card-cancel">
      <button className="danger" disabled={busy} onClick={cancel}>{busy ? '취소하는 중…' : '작업 취소'}</button>
      <p className="error" role="alert">{error}</p>
    </div>
  )
}

const drafts = new Map<string, string>() // 상세 창을 닫았다 열어도 쓰던 글을 남긴다

// 카드에 이어서 보내는 글: 완료 카드의 추가 작업, 진행 중 카드의 요청 보충.
function SendBox({ id, title, placeholder, label, send }: { id: string; title: string; placeholder: string; label: string; send: (text: string) => Promise<void> }) {
  const [text, setLocal] = useState(() => drafts.get(id) ?? '')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  const setText = (next: string) => {
    if (next) drafts.set(id, next)
    else drafts.delete(id)
    if (mounted.current) setLocal(next)
  }
  const submit = async () => {
    if (!text.trim() || sending) return
    setSending(true)
    setError('')
    try {
      await send(text)
      setText('')
    } catch (err) {
      if (mounted.current) setError((err as Error).message)
    }
    if (mounted.current) setSending(false)
  }
  return (
    <div className="answer follow-up">
      <h2>{title}</h2>
      <textarea
        rows={2}
        placeholder={placeholder}
        aria-label={`${title} 내용`}
        disabled={sending}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return // 한글 조합을 끝내는 Enter로는 보내지 않는다
          e.preventDefault()
          submit()
        }}
      />
      <button className="primary" disabled={sending || !text.trim()} onClick={submit}>{label}</button>
      <p className="error" role="alert">{error}</p>
    </div>
  )
}

// 창을 닫았다 열어도 쓰던 글과 고른 것이 남도록 질문마다 기억한다.
type AnswerState = { picks: number[][]; texts: string[]; sending: boolean; error: string }
const answers = new Map<string, AnswerState>()

function Answer({ id, session, card }: { id: string; session: string; card: Card }) {
  const questions = cardQuestions(card)
  const fresh = (): AnswerState => ({ picks: questions.map(() => []), texts: questions.map(() => ''), sending: false, error: '' })
  const [state, setLocal] = useState(() => answers.get(id) ?? fresh())
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  const setState = (next: AnswerState) => {
    answers.set(id, next)
    if (mounted.current) setLocal(next)
  }
  const { picks, texts, sending, error } = state
  const instant = questions.length === 1 && !questions[0].multi // 하나만 고르면 끝나는 질문은 누르는 즉시 보낸다
  const complete = (s: AnswerState) => questions.every((_, i) => s.picks[i].length || s.texts[i].trim())

  const submit = async (s: AnswerState) => {
    setState({ ...s, sending: true, error: '' })
    try {
      await api.answer(session, card.id, s.picks, s.texts)
    } catch (err) {
      return setState({ ...s, sending: false, error: (err as Error).message })
    }
    await sleep(5000) // 카드가 옮겨질 때까지 두 번 보내지 않게 한다
    answers.delete(id)
    if (mounted.current) setLocal(fresh())
  }
  const change = (s: AnswerState) => (instant ? submit(s) : setState(s))

  return (
    <div className="answer">
      {questions.map((q, i) => (
        <Fragment key={i}>
          {questions.length > 1 && <p>{q.question}</p>}
          <div className="options" role="group" aria-label={q.question}>
            {q.options.map((label, n) => (
              <button
                key={n}
                data-question={i}
                data-option={n}
                aria-pressed={picks[i].includes(n)}
                disabled={sending}
                onClick={() => {
                  const next = { ...state, picks: [...picks], texts: [...texts] }
                  if (!q.multi) { next.picks[i] = [n]; next.texts[i] = '' }
                  else next.picks[i] = picks[i].includes(n) ? picks[i].filter((x) => x !== n) : [...picks[i], n].sort()
                  change(next)
                }}
              >{label}{q.details?.[n] && <span className="option-detail">{q.details[n]}</span>}</button>
            ))}
          </div>
          <textarea
            rows={2}
            placeholder="직접 입력"
            aria-label={`${q.question} 직접 입력`}
            disabled={sending}
            value={texts[i]}
            onChange={(e) => {
              const next = { ...state, picks: [...picks], texts: [...texts] }
              next.texts[i] = e.target.value
              if (!q.multi && e.target.value.trim()) next.picks[i] = []
              setState(next)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return // 한글 조합을 끝내는 Enter로는 보내지 않는다
              e.preventDefault()
              if (complete(state)) submit(state)
            }}
          />
        </Fragment>
      ))}
      <button className="primary" disabled={sending || !complete(state)} onClick={() => submit(state)}>답 보내기</button>
      <p className="error" role="alert">{error}</p>
    </div>
  )
}
