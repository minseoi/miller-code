// 세션의 칸반보드와 카드 상세 창. 상세 창에서 Claude의 질문에 답한다.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { api, type Card, type Session } from '../api'
import { activate, activeId, floatOpen, openFloat, tabs } from '../workspace'
import { STATUSES, cardMatches, cardNumber, cardQuestions, type Status } from '../../../shared/board'
import { getState, openBoard, refreshSessions, useStore } from './store'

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
type Drag = { id: string; status: Status; before: string | null }

export function Board({ board }: { board: { id: string; title: string } }) {
  const { sessions } = useStore()
  const title = sessions.find((s) => s.id === board.id)?.title ?? board.title
  const [cards, setCards] = useState<Card[]>([]) // 배열은 오래된 것부터, 칸에는 거꾸로 보여 최근 카드가 위
  const [query, setQuery] = useState(lastSearch.session === board.id ? lastSearch.query : '')
  const [drag, setDrag] = useState<Drag | null>(null)
  const [dragging, setDragging] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)
  const latest = useRef({ cards, drag })
  latest.current = { cards, drag }
  lastSearch = { session: board.id, query }

  const load = async () => {
    const loaded = await api.loadBoard(board.id)
    // 끄는 중에 다시 그리면 드래그가 끊긴다. 놓을 때 다시 읽는다.
    if (getState().board?.id !== board.id || latest.current.drag || JSON.stringify(loaded) === JSON.stringify(latest.current.cards)) return
    const focused = (document.activeElement as HTMLElement | null)?.dataset.card ?? null
    flushSync(() => setCards(loaded))
    focusCard(focused)
  }
  useEffect(() => {
    reload = load
    load()
    return () => { reload = () => {} }
  }, [])

  const moveCard = (id: string, status: Status, beforeId?: string | null) => {
    const next = [...cards]
    const [card] = next.splice(next.findIndex((c) => c.id === id), 1)
    const moved = { ...card, status, read: card.status !== status ? status === 'done' : card.read }
    next.splice(beforeId ? next.findIndex((c) => c.id === beforeId) : next.length, 0, moved)
    setCards(next)
    api.moveCard(board.id, id, status, beforeId).catch(console.error).then(load)
  }

  // 끄는 동안에는 끌고 있는 카드를 놓일 자리에 미리 보여 준다.
  const columnCards = (status: Status) => {
    const own = cards.filter((c) => c.status === status && c.id !== drag?.id && cardMatches(c, query.trim().toLowerCase())).reverse()
    const card = drag && cards.find((c) => c.id === drag.id)
    if (!drag || !card || drag.status !== status) return own
    const at = drag.before ? own.findIndex((c) => c.id === drag.before) : -1
    own.splice(at < 0 ? own.length : at, 0, card)
    return own
  }
  const dragOver = (e: React.DragEvent, status: Status, list: HTMLElement) => {
    if (!drag) return
    e.preventDefault()
    const next = [...list.children].find((c) => {
      const { top, height } = c.getBoundingClientRect()
      return (c as HTMLElement).dataset.card !== drag.id && e.clientY < top + height / 2
    }) as HTMLElement | undefined
    const before = next?.dataset.card ?? null
    if (drag.status !== status || drag.before !== before) setDrag({ ...drag, status, before })
  }
  const dragStart = (e: React.DragEvent<HTMLButtonElement>, card: Card) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', card.title)
    const own = cards.filter((c) => c.status === card.status).reverse()
    setDrag({ id: card.id, status: card.status, before: own[own.indexOf(card) + 1]?.id ?? null })
    requestAnimationFrame(() => setDragging(true)) // 드래그 이미지가 만들어진 다음에 원본을 흐리게 한다
    // 다른 칸으로 옮기면 React가 카드를 새로 그려서, 원래 노드에 직접 건다. 취소하면 원래 자리로 돌아간다.
    e.currentTarget.addEventListener('dragend', () => { setDrag(null); setDragging(false); load() }, { once: true })
  }

  return (
    <section id="board-view">
      <div className="board-head">
        <button id="back" className="icon" aria-label="세션 목록으로 돌아가기" title="뒤로" onClick={() => { openBoard(null); refreshSessions() }}>←</button>
        <h2 id="board-title" title={title}>{title}</h2>
      </div>
      <input id="board-search" type="search" placeholder="카드 검색" aria-label="카드 검색" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
      <div id="board">
        {STATUSES.map(([status, label]) => {
          const own = columnCards(status)
          return (
            <section
              key={status}
              className="column"
              data-status={status}
              onDragOver={(e) => dragOver(e, status, e.currentTarget.querySelector('.cards')!)}
              onDrop={(e) => {
                if (!drag) return
                e.preventDefault()
                // 화면에서 바로 위에 보이는 카드가 배열에서는 바로 뒤에 온다
                const list = columnCards(status)
                moveCard(drag.id, status, list[list.findIndex((c) => c.id === drag.id) - 1]?.id ?? null)
              }}
            >
              <h3>{label}<span className="count">{cards.filter((c) => c.status === status && cardMatches(c, query.trim().toLowerCase())).length}</span></h3>
              <div className="cards">
                {own.map((card) => {
                  const steps = card.steps ?? []
                  const note = card.status === 'needs_decision' ? card.question : steps.length ? `${steps.filter((s) => s.done).length}/${steps.length}` : ''
                  return (
                    <button
                      key={card.id}
                      className={['card', card.status === 'done' && !card.read && 'unread', dragging && drag?.id === card.id && 'dragging'].filter(Boolean).join(' ')}
                      data-card={card.id}
                      draggable
                      onClick={() => setDetail(card.id)}
                      onDragStart={(e) => dragStart(e, card)}
                    >
                      <span className="card-number">{cardNumber(card)}</span>{card.title}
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
          onMove={(status) => moveCard(detail!, status)}
          onRead={async () => { await api.markRead(board.id, detail!); await load() }}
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

function Markdown({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => MillerCodeEditor.renderMarkdown(box.current!, text), [text])
  return <div className="rich result" ref={box} />
}

function Detail({ card, open, session, onMove, onRead, onClose, onOpen, cards }: {
  card: Card | null
  open: boolean
  session: string
  onMove: (status: Status) => void
  onRead: () => Promise<void>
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
            <label htmlFor="detail-status">상태</label>
            <select id="detail-status" value={card.status} onChange={(e) => onMove(e.target.value as Status)}>
              {STATUSES.map(([status, label]) => <option key={status} value={status}>{label}</option>)}
            </select>
          </div>
          <hr />
          <div id="detail-body">
            {card.body && <><h2>요청 내용</h2><p className="request">{card.body}</p></>}
            {card.question && (
              <>
                <h2>결정할 것</h2>
                {!(deciding && (card.questions?.length ?? 0) > 1) && <p>{card.question}</p>}
                {deciding
                  ? <Answer key={`${session}/${card.id}/${card.question}`} id={`${session}/${card.id}/${card.question}`} session={session} card={card} />
                  : <ul>{(card.options ?? []).map((o, i) => <li key={i}>{o}</li>)}</ul>}
              </>
            )}
            {card.parent && <><h2>이어 받은 작업</h2><CardLinks ids={[card.parent]} cards={cards} onOpen={onOpen} /></>}
            {card.answer && <><h2>결정한 내용</h2><p>{card.answer}</p></>}
            {card.result && <><h2>결과</h2><Markdown text={card.result} /></>}
            {!!card.steps?.length && <><h2>할 일</h2><ul className="steps">{card.steps.map((s, i) => <li key={i} className={s.done ? 'done' : undefined}>{s.text}</li>)}</ul></>}
            {!!card.followUps?.length && <><h2>이어진 작업</h2><CardLinks ids={card.followUps} cards={cards} onOpen={onOpen} /></>}
            {card.status === 'done' && <FollowUp key={`${session}/${card.id}`} id={`${session}/${card.id}`} session={session} card={card} />}
          </div>
          <button id="mark-read" className="primary" hidden={card.status !== 'done' || !!card.read} onClick={async () => { await onRead(); dialog.current!.close() }}>읽었어요</button>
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

// 완료 카드에 이어서 할 일을 보낸다. 창을 닫았다 열어도 쓰던 글이 남도록 카드마다 기억한다.
const followUps = new Map<string, string>()

function FollowUp({ id, session, card }: { id: string; session: string; card: Card }) {
  const [text, setLocal] = useState(() => followUps.get(id) ?? '')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  const setText = (next: string) => {
    if (next) followUps.set(id, next)
    else followUps.delete(id)
    if (mounted.current) setLocal(next)
  }
  const submit = async () => {
    if (!text.trim() || sending) return
    setSending(true)
    setError('')
    try {
      await api.followUp(session, card.id, text)
      setText('')
    } catch (err) {
      if (mounted.current) setError((err as Error).message)
    }
    if (mounted.current) setSending(false)
  }
  return (
    <div className="answer follow-up">
      <h2>추가 작업</h2>
      <textarea
        rows={2}
        placeholder="이 작업에 이어서 할 일"
        aria-label="추가 작업 내용"
        disabled={sending}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return // 한글 조합을 끝내는 Enter로는 보내지 않는다
          e.preventDefault()
          submit()
        }}
      />
      <button className="primary" disabled={sending || !text.trim()} onClick={submit}>추가 작업</button>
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
              >{label}</button>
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
