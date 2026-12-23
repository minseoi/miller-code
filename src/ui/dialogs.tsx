// 대화상자: 확인, 설정, 저장, 원격 작업 공간 추가
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api, apiIn, hostPath, isRemote, type Peer, type Space } from './api'
import { enableFloat, floatEnabled, focusTerminal, openFolder, spaces, wasSaved, type Tab } from './workspace'

// 열 때 상태를 먼저 그려 놓고 띄운다.
function useOpener<T>(setState: (value: T) => void) {
  const ref = useRef<HTMLDialogElement>(null)
  const open = (value: T) => {
    flushSync(() => setState(value))
    ref.current!.returnValue = ''
    ref.current!.showModal()
  }
  return [ref, open] as const
}

// ── 확인 ──

type Question = { title: string; detail: string; action: string; done: (ok: boolean) => void }
let askNow = (_: Question) => {}
export const ask = (title: string, detail: string, action: string) =>
  new Promise<boolean>((done) => askNow({ title, detail, action, done }))

function Confirm() {
  const [question, setQuestion] = useState<Question | null>(null)
  const [ref, open] = useOpener(setQuestion)
  useEffect(() => { askNow = open })
  const close = () => {
    focusTerminal()
    question?.done(ref.current!.returnValue === 'ok')
  }
  return (
    <dialog id="confirm" ref={ref} aria-labelledby="confirm-title" onClose={close}>
      <form method="dialog">
        <h2 id="confirm-title">{question?.title}</h2>
        <p id="confirm-detail">{question?.detail}</p>
        <div className="actions">
          <button value="cancel">취소</button>
          <button id="confirm-ok" value="ok" className="danger">{question?.action}</button>
        </div>
      </form>
    </dialog>
  )
}

// ── 설정 ──

const systemDark = matchMedia('(prefers-color-scheme: dark)')
function applyTheme() {
  const theme = localStorage.getItem('theme') ?? 'system'
  document.documentElement.dataset.theme = (theme === 'system' ? systemDark.matches : theme === 'dark') ? 'dark' : 'light'
}
systemDark.addEventListener('change', applyTheme)
applyTheme()

const remoteEnabled = () => localStorage.getItem('remoteEnabled') === '1'
type RemoteStatus = { error?: string; served?: boolean; url?: string; port?: number } | null
const remoteText = (status: RemoteStatus) =>
  !status ? '' : status.error ?? (status.served ? status.url : `tailscale serve --bg ${status.port} 실행 필요`)

const PAGES = [['agent', '에이전트'], ['look', '화면'], ['lab', '실험실']] as const
type Values = { program: string; float: boolean; theme: string; remote: boolean }
const current = (): Values => ({
  program: localStorage.getItem('claudeProgram') || 'claude',
  float: floatEnabled(),
  theme: localStorage.getItem('theme') ?? 'system',
  remote: remoteEnabled(),
})

let openSettingsNow = () => {}
export const openSettings = () => openSettingsNow()

function Settings() {
  const [page, setPage] = useState<(typeof PAGES)[number][0]>('agent')
  const [values, setValues] = useState(current)
  const [status, setStatus] = useState<RemoteStatus>(null)
  const [ref, open] = useOpener((value: Values) => { setPage('agent'); setValues(value) })
  const set = (change: Partial<Values>) => setValues({ ...values, ...change })
  const applyRemote = async () => setStatus(await api.setRemote(remoteEnabled()))

  useEffect(() => { openSettingsNow = () => open(current()) })
  useEffect(() => {
    applyRemote()
    api.setHost({ claudeProgram: current().program }) // 원격 기기가 새 Claude를 켤 때도 같은 프로그램을 쓴다
  }, [])

  const close = () => {
    if (ref.current!.returnValue === 'save') {
      localStorage.setItem('claudeProgram', values.program.trim())
      api.setHost({ claudeProgram: values.program.trim() || 'claude' })
      if (values.float !== floatEnabled()) enableFloat(values.float)
      localStorage.setItem('theme', values.theme)
      api.setTheme(values.theme) // 창 테두리와 기본 대화상자 색
      applyTheme()
      if (values.remote !== remoteEnabled()) {
        localStorage.setItem('remoteEnabled', values.remote ? '1' : '0')
        applyRemote()
      }
    }
    focusTerminal()
  }

  return (
    <dialog id="settings" ref={ref} aria-labelledby="settings-title" onClose={close}>
      <form method="dialog">
        <div className="settings-side">
          <h2 id="settings-title">설정</h2>
          <div role="tablist" aria-orientation="vertical">
            {PAGES.map(([name, label]) => (
              <button key={name} type="button" id={`${name}-tab`} role="tab" aria-controls={name} aria-selected={page === name} onClick={() => setPage(name)}>{label}</button>
            ))}
          </div>
        </div>
        <div id="agent" role="tabpanel" aria-labelledby="agent-tab" hidden={page !== 'agent'}>
          <label htmlFor="claude-program">Claude 프로그램</label>
          <input id="claude-program" placeholder="claude" spellCheck={false} autoComplete="off" autoFocus value={values.program} onChange={(e) => set({ program: e.target.value })} />
        </div>
        <div id="look" role="tabpanel" aria-labelledby="look-tab" hidden={page !== 'look'}>
          <label htmlFor="theme">테마</label>
          <select id="theme" value={values.theme} onChange={(e) => set({ theme: e.target.value })}>
            <option value="system">시스템</option>
            <option value="dark">다크</option>
            <option value="light">라이트</option>
          </select>
        </div>
        <div id="lab" role="tabpanel" aria-labelledby="lab-tab" hidden={page !== 'lab'}>
          <label className="switch">플로팅 디스플레이<input id="float-enabled" type="checkbox" role="switch" checked={values.float} onChange={(e) => set({ float: e.target.checked })} /></label>
          <label className="switch">원격 접속 (휴대폰·다른 컴퓨터)<input id="remote-enabled" type="checkbox" role="switch" checked={values.remote} onChange={(e) => set({ remote: e.target.checked })} /></label>
          <p id="remote-status">{remoteText(status)}</p>
        </div>
        <div className="actions">
          <button type="button" id="settings-cancel" onClick={() => ref.current!.close()}>취소</button>
          <button value="save" className="primary">저장</button>
        </div>
      </form>
    </dialog>
  )
}

// ── 저장: 아직 파일이 없는 문서에 이름과 위치를 정한다 ──

type Saving = { t: Tab; dir: string; name: string; error: string; force: boolean }
let openSaveNow = (_: Saving) => {}
export const openSave = (t: Tab, error = '') => openSaveNow({ t, dir: t.folder, name: /\.\w+$/.test(t.name) ? t.name : `${t.name}.md`, error, force: false })

function Save() {
  const [saving, setSaving] = useState<Saving | null>(null)
  const [ref, open] = useOpener(setSaving)
  const name = useRef<HTMLInputElement>(null)
  useEffect(() => {
    openSaveNow = (next) => {
      open(next)
      name.current!.focus()
      name.current!.setSelectionRange(0, next.name.lastIndexOf('.'))
    }
  })
  // 닫은 뒤에 끝난 요청은 버린다.
  const live = useRef(saving)
  live.current = saving
  const update = (change: Partial<Saving>) => setSaving((s) => s && { ...s, error: '', force: false, ...change })

  const pick = async () => {
    const dir = await api.pickFolder(saving!.dir)
    if (dir) update({ dir })
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const { t, dir, name, force } = saving!
    const content = t.term.getText()
    const result = await apiIn(t.folder).saveDocument({ dir, name, content, base: null, force })
    if (!live.current) return
    if (result.conflict) return update({ error: '같은 이름의 파일이 있습니다', force: true })
    if (result.error) return update({ error: result.error })
    wasSaved(t, content, result)
    ref.current!.close()
  }

  return (
    <dialog id="save" ref={ref} aria-labelledby="save-title" onClose={() => { setSaving(null); focusTerminal() }}>
      <form id="save-form" onSubmit={submit}>
        <h2 id="save-title">저장</h2>
        <label htmlFor="save-name">파일 이름</label>
        <input id="save-name" ref={name} spellCheck={false} autoComplete="off" value={saving?.name ?? ''} onChange={(e) => update({ name: e.target.value })} />
        <label htmlFor="save-pick">저장 위치</label>
        {/* 다른 컴퓨터의 공간이면 그 공간의 맨 위 폴더에 저장한다(이 컴퓨터의 폴더 선택 창으로는 고를 수 없다). */}
        <div className="save-place"><span id="save-dir" title={saving ? hostPath(saving.dir) : undefined}>{saving && hostPath(saving.dir)}</span>{!isRemote(saving?.dir) && <button id="save-pick" type="button" onClick={pick}>변경</button>}</div>
        <p id="save-error" role="alert">{saving?.error}</p>
        <div className="actions">
          <button type="button" id="save-cancel" onClick={() => ref.current!.close()}>취소</button>
          <button id="save-ok" className="primary">{saving?.force ? '덮어쓰기' : '확인'}</button>
        </div>
      </form>
    </dialog>
  )
}

// ── 원격 작업 공간 추가 ── tailnet의 다른 컴퓨터를 고르고, 그 컴퓨터가 공유한 작업 공간을 고른다.

let openRemoteNow = () => {}
export const openRemoteSpace = () => openRemoteNow()

function RemoteSpace() {
  const [peers, setPeers] = useState<Peer[] | null>(null)
  const [host, setHost] = useState('')
  const [list, setList] = useState<Space[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ref, open] = useOpener((_: null) => { setPeers(null); setHost(''); setList(null); setError(''); setBusy(false) })
  useEffect(() => {
    openRemoteNow = () => {
      open(null)
      api.hostPeers().then(setPeers, (err: Error) => { setPeers([]); setError(err.message) })
    }
  })
  const load = async (target: string) => {
    if (!target.trim()) return
    setHost(target)
    setBusy(true)
    setError('')
    setList(null)
    try {
      setList(await api.hostSpaces(target.trim()))
    } catch (err) {
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
    setBusy(false)
  }
  const added = new Set(spaces().map((s) => s.path))
  const add = async (space: Space) => {
    ref.current!.close()
    await openFolder(space)
  }

  return (
    <dialog id="remote-space" ref={ref} aria-labelledby="remote-space-title" onClose={() => focusTerminal()}>
      <form onSubmit={(e) => { e.preventDefault(); load(host) }}>
        <h2 id="remote-space-title">다른 컴퓨터의 작업 공간</h2>
        <label htmlFor="remote-host">컴퓨터</label>
        <div className="remote-host">
          <input id="remote-host" placeholder="tailnet 기기 이름 또는 주소" spellCheck={false} autoComplete="off" value={host} onChange={(e) => setHost(e.target.value)} />
          <button id="remote-find" disabled={busy || !host.trim()}>{busy ? '찾는 중…' : '찾기'}</button>
        </div>
        {!list && (
          <ul className="remote-peers">
            {peers === null && <li className="muted">tailnet 기기를 읽는 중…</li>}
            {peers?.map((peer) => (
              <li key={peer.host}>
                <button type="button" className={peer.online ? '' : 'offline'} onClick={() => load(peer.host)} title={peer.host}>
                  <span>{peer.name}</span><small>{peer.online ? peer.os : '꺼짐'}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {list && (
          <ul className="remote-spaces">
            {!list.length && <li className="muted">이 컴퓨터가 공유한 작업 공간이 없습니다. 그 컴퓨터의 Miller Code에서 작업 공간을 오른쪽 클릭해 ‘원격 공유’를 켜거나, 서버라면 miller-server share &lt;폴더&gt;로 공유하세요.</li>}
            {list.map((space) => (
              <li key={space.path}>
                <button type="button" disabled={added.has(space.path)} onClick={() => add(space)} title={hostPath(space.path)}>
                  <span>{space.name}</span><small>{added.has(space.path) ? '추가됨' : hostPath(space.path)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p id="remote-error" role="alert">{error}</p>
        <div className="actions">
          {list && <button type="button" onClick={() => { setList(null); setError('') }}>다른 컴퓨터</button>}
          <button type="button" id="remote-cancel" onClick={() => ref.current!.close()}>닫기</button>
        </div>
      </form>
    </dialog>
  )
}

export function Dialogs() {
  return <><Confirm /><Settings /><Save /><RemoteSpace /></>
}
