// 대화상자: 확인, 설정, 저장, 원격 작업 공간 추가
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api, apiIn, errorText, hostPath, isRemote, type Device, type Peer, type RelayInfo, type Space } from './api'
import { LIMIT_NAMES, LOGIN_STEPS, resetText, SWITCH_NOTE, type ClaudeAccount, type ClaudeAccounts, type ClaudeLogin } from '../../shared/claude'
import { enableFloat, floatEnabled, focusTerminal, openFolder, spaces, wasSaved, type Tab } from './workspace'
import { refreshSessions } from './left/store'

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
type RemoteStatus = { error?: string; served?: boolean; url?: string; port?: number; command?: string } | null
const remoteText = (status: RemoteStatus) =>
  !status ? '' : status.error ?? (status.served ? `열림: ${status.url}` : `tailnet에 열려면 터미널에서: ${status.command}`)
let hostPort = 443 // host.json의 httpsPort. 설정 창을 열 때 다시 읽는다
const validPort = (text: string) => /^\d+$/.test(text.trim()) && +text >= 1 && +text <= 65535

const PAGES = [['agent', '에이전트'], ['claude', 'Claude 계정'], ['look', '화면'], ['remote', '원격'], ['lab', '실험실']] as const
type Values = { program: string; float: boolean; theme: string; remote: boolean; httpsPort: string }
const current = (): Values => ({
  program: localStorage.getItem('claudeProgram') || 'claude',
  float: floatEnabled(),
  theme: localStorage.getItem('theme') ?? 'system',
  remote: remoteEnabled(),
  httpsPort: String(hostPort),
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

  useEffect(() => {
    openSettingsNow = () => {
      open(current())
      // 그사이 tailscale serve를 켰을 수 있으니 열 때마다 상태를 다시 본다
      api.getHost().then((host: { httpsPort?: number }) => {
        hostPort = host.httpsPort ?? 443
        setValues((v) => ({ ...v, httpsPort: String(hostPort) }))
        if (remoteEnabled()) applyRemote()
      })
    }
  })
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
      const portChanged = validPort(values.httpsPort) && +values.httpsPort !== hostPort
      if (portChanged) hostPort = +values.httpsPort
      const remoteChanged = values.remote !== remoteEnabled()
      if (remoteChanged) localStorage.setItem('remoteEnabled', values.remote ? '1' : '0')
      if (portChanged || remoteChanged) Promise.resolve(portChanged && api.setHost({ httpsPort: hostPort })).then(applyRemote)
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
        <div id="claude" role="tabpanel" aria-labelledby="claude-tab" hidden={page !== 'claude'}>
          <ClaudeAccountView visible={page === 'claude'} />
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
        </div>
        <div id="remote" role="tabpanel" aria-labelledby="remote-tab" hidden={page !== 'remote'}>
          <label className="switch">Tailscale로 원격 접속<input id="remote-enabled" type="checkbox" role="switch" checked={values.remote} onChange={(e) => set({ remote: e.target.checked })} /></label>
          <div className="remote-port">
            <label htmlFor="https-port">https 포트</label>
            <input id="https-port" inputMode="numeric" aria-invalid={!validPort(values.httpsPort)} value={values.httpsPort} onChange={(e) => set({ httpsPort: e.target.value })} />
            <small className="muted">443을 다른 서비스가 쓰고 있으면 8443처럼 다른 포트를 고르세요</small>
          </div>
          <p id="remote-status">{values.remote ? remoteText(status) : ''}</p>
          <RelaySettings visible={page === 'remote'} />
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

// ── 릴레이 ── Tailscale 없는 기기가 내 VPS의 릴레이를 거쳐 붙는다. 기기는 연결 코드를 복사해 가서 등록한다.
// 설정 창의 저장과 따로, 누르는 즉시 적용한다(비밀값과 연결 상태가 걸려 있다).
const time = (t: number) => new Date(t).toLocaleString('ko', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const RELAY_STATUS = { off: '꺼짐', connecting: '연결하는 중…', connected: '연결됨', disconnected: '연결 안 됨' }

// 이 컴퓨터의 Claude Code 계정과 남은 사용 한도. 볼 때마다 새로 읽는다(호스트가 1분 동안 기억한다).
function ClaudeAccountView({ visible }: { visible: boolean }) {
  const [info, setInfo] = useState<ClaudeAccount | null>(null)
  useEffect(() => {
    if (!visible) return
    let live = true
    api.claudeAccount().then((next: ClaudeAccount) => { if (live) setInfo(next) }, (err: Error) => { if (live) setInfo({ account: null, usage: null, error: err.message }) })
    return () => { live = false }
  }, [visible])
  if (!info) return <p className="muted">읽는 중…</p>
  const { usage, error } = info
  return (
    <div className="claude-account">
      <AccountSwitcher visible={visible} usage={usage} onChanged={() => api.claudeAccount().then(setInfo, () => {})} />
      {error && <p className="muted">{error}</p>}
    </div>
  )
}

// 저장해 둔 Claude 계정들: 지금 계정 저장, 다른 계정으로 바꾸기, 지우기
function AccountSwitcher({ visible, usage, onChanged }: { visible: boolean; usage: ClaudeAccount['usage']; onChanged: () => void }) {
  const [list, setList] = useState<ClaudeAccounts | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [login, setLogin] = useState<ClaudeLogin | null>(null) // 진행 중인 계정 등록
  const [code, setCode] = useState('')
  useEffect(() => {
    if (!visible) return
    api.claudeAccounts('list').then(setList, (err: Error) => setError(errorText(err)))
  }, [visible])
  const startLogin = async () => {
    setBusy('login')
    setError('')
    try {
      const next: ClaudeLogin = await api.claudeAccounts('login')
      setLogin(next)
      setCode('')
      window.open(next.url) // 기본 브라우저로 연다
    } catch (err) {
      setError(errorText(err as Error))
    } finally {
      setBusy('')
    }
  }
  const finishLogin = async () => {
    setBusy('login-code')
    setError('')
    try {
      setList(await api.claudeAccounts('login-code', login!.login, code))
      setLogin(null)
    } catch (err) {
      setError(errorText(err as Error))
      setLogin(null) // 실패한 로그인은 호스트가 정리한다. 다시 추가를 누른다
    } finally {
      setBusy('')
    }
  }
  const cancelLogin = () => { if (login) api.claudeAccounts('login-cancel', login.login).catch(() => {}); setLogin(null) }
  const run = async (action: string, id?: string) => {
    setBusy(action + (id ?? ''))
    setError('')
    try {
      setList(await api.claudeAccounts(action, id))
      if (action === 'use') onChanged()
    } catch (err) {
      setError(errorText(err as Error))
    } finally {
      setBusy('')
    }
  }
  if (!list) return error ? <p className="muted">{error}</p> : null
  return (
    <div className="claude-accounts">
      <h3>이 컴퓨터의 Claude 계정</h3>
      <ul role="radiogroup" aria-label="Claude 계정">
        {list.accounts.map((a) => (
          <li key={a.id}>
            <label>
              <input type="radio" name="claude-account" checked={a.current} disabled={!!busy} onChange={() => run('use', a.id)} />
              <span className="name">{a.email ?? a.name}{a.plan && <small> · {a.plan}</small>}</span>
            </label>
            {busy === 'use' + a.id && <small className="muted">바꾸는 중…</small>}
            {!a.current && <button type="button" className="link" disabled={!!busy} onClick={() => run('remove', a.id)}>지우기</button>}
            {/* 지금 쓰는 계정은 그 줄 안에 남은 사용 한도까지 담아 한 덩어리로 보인다 */}
            {a.current && usage && <Limits usage={usage} />}
          </li>
        ))}
        {!list.accounts.length && <li className="muted">등록한 계정이 없습니다</li>}
      </ul>
      {login ? (
        <div className="claude-login">
          <p>{LOGIN_STEPS} <a href={login.url} target="_blank" rel="noreferrer">로그인 페이지 다시 열기</a></p>
          <div className="claude-login-code">
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="코드" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (code.trim()) finishLogin() } }} />
            <button type="button" className="primary" disabled={!code.trim() || !!busy} onClick={finishLogin}>{busy === 'login-code' ? '확인하는 중…' : '등록'}</button>
            <button type="button" disabled={busy === 'login-code'} onClick={cancelLogin}>취소</button>
          </div>
        </div>
      ) : (
        <div className="claude-accounts-actions">
          <button type="button" disabled={!!busy} onClick={startLogin}>{busy === 'login' ? '여는 중…' : '＋ 계정 등록'}</button>
        </div>
      )}
      <small className="muted">{SWITCH_NOTE}</small>
      {error && <p className="error">{error}</p>}
    </div>
  )
}

function Limits({ usage }: { usage: NonNullable<ClaudeAccount['usage']> }) {
  return (
    <div className="limits">
      {LIMIT_NAMES.map(([key, label]) => {
        const limit = usage[key]
        if (!limit) return null
        return (
          <div key={key} className="limit">
            <div className="limit-head"><span>{label}</span><span>{100 - limit.used}% 남음</span></div>
            <div className="limit-bar" role="meter" aria-label={label} aria-valuenow={limit.used} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${limit.used}%` }} data-high={limit.used >= 80 || undefined} /></div>
            <small className="muted">{limit.used}% 사용 · {resetText(limit.resetsAt)}</small>
          </div>
        )
      })}
    </div>
  )
}

function RelaySettings({ visible }: { visible: boolean }) {
  const [info, setInfo] = useState<RelayInfo | null>(null)
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [code, setCode] = useState<{ code: string; expires: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const refresh = () => api.getRelay().then((next: RelayInfo) => { setInfo(next); setUrl((u) => u || next.url) })
  useEffect(() => {
    if (!visible) return
    refresh()
    setCode(null)
    setError('')
    const timer = setInterval(refresh, 5000) // 기기 접속 상태
    return () => clearInterval(timer)
  }, [visible])
  useEffect(() => { api.onRelayStatus(() => refresh()) }, [])
  const run = async (action: () => Promise<RelayInfo | void>) => {
    setError('')
    try {
      const next = await action()
      if (next) setInfo(next)
    } catch (err) {
      setError(errorText(err))
    }
  }
  const apply = () => run(async () => {
    const next = await api.setRelay({ url, ...(secret ? { secret } : {}) })
    setSecret('')
    return next
  })
  const makeCode = () => run(async () => { setCode(await api.relayCode()); setCopied(false) })
  const copy = async (text: string) => { await navigator.clipboard.writeText(text); setCopied(true) }
  const revoke = (device: Device) => run(async () => {
    if (await ask(`‘${device.name}’의 연결을 끊을까요?`, '이 기기는 바로 끊기고, 다시 쓰려면 새 연결 코드로 연결해야 합니다.', '연결 끊기')) return api.revokeDevice(device.id)
  })
  const changed = url.trim().replace(/\/+$/, '') !== (info?.url ?? '') || !!secret

  return (
    <section className="relay">
      <h3>릴레이 <small className={`relay-state ${info?.status ?? ''}`}>{info ? RELAY_STATUS[info.status] : ''}</small></h3>
      <p className="muted">Tailscale 없는 기기(휴대폰, 회사 PC)가 내 VPS의 릴레이를 거쳐 이 컴퓨터에 붙습니다. 내용은 종단 간 암호화되어 릴레이는 읽지 못합니다.</p>
      <label htmlFor="relay-url">릴레이 주소</label>
      <input id="relay-url" placeholder="https://relay.example.com" spellCheck={false} autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} />
      <label htmlFor="relay-secret">릴레이 비밀값 (MILLER_RELAY_SECRET)</label>
      <div className="relay-row">
        <input id="relay-secret" type="password" placeholder={info?.hasSecret ? '저장됨 (바꿀 때만 입력)' : ''} autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
        <button type="button" id="relay-apply" disabled={!changed} onClick={apply}>{url.trim() || !info?.url ? '적용' : '끄기'}</button>
      </div>
      {!!info?.error && <p className="relay-error">{info.error}</p>}
      {info?.status === 'connected' && (
        <>
          <div className="relay-row relay-code-actions">
            <button type="button" id="relay-code" onClick={makeCode}>연결 코드 만들기</button>
            {code && <span className="muted">{new Date(code.expires).toLocaleTimeString('ko', { hour: 'numeric', minute: '2-digit' })}까지, 한 번만 쓸 수 있습니다</span>}
          </div>
          {code && (
            <div className="relay-code">
              <textarea id="relay-code-text" readOnly value={code.code} onFocus={(e) => e.target.select()} />
              <div className="relay-row">
                <button type="button" id="relay-copy" className="primary" onClick={() => copy(code.code)}>{copied ? '복사함' : '연결 코드 복사'}</button>
              </div>
              <p className="muted">다른 기기로 옮겨 붙여 넣으세요. 휴대폰은 웹앱의 설정 › 컴퓨터에, 다른 컴퓨터의 Miller Code에서는 작업 공간 + › 다른 컴퓨터의 작업 공간…에 붙여 넣습니다.</p>
            </div>
          )}
        </>
      )}
      {!!info?.devices.length && (
        <>
          <h4>연결한 기기</h4>
          <ul className="relay-devices">
            {info.devices.map((device) => (
              <li key={device.id}>
                <span className={`dot ${device.online ? 'on' : ''}`} />
                <span className="name">{device.name}</span>
                <small>{device.online ? '접속 중' : `마지막 ${time(device.lastSeen)}`}</small>
                <button type="button" className="danger-text" onClick={() => revoke(device)}>연결 끊기</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {!!error && <p className="relay-error" role="alert">{error}</p>}
    </section>
  )
}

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
      // 연결 코드면 먼저 이 컴퓨터를 그 호스트에 등록한다(릴레이를 거친다).
      const address = target.includes('miller1-') ? await api.pairHost(target.trim()) : target.trim()
      if (address !== target.trim()) setHost('')
      setList(await api.hostSpaces(address))
    } catch (err) {
      setError(errorText(err))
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
          <input id="remote-host" placeholder="tailnet 기기 이름, 주소 또는 연결 코드" spellCheck={false} autoComplete="off" value={host} onChange={(e) => setHost(e.target.value)} />
          <button id="remote-find" disabled={busy || !host.trim()}>{busy ? '찾는 중…' : host.includes('miller1-') ? '연결' : '찾기'}</button>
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

// ── 고르기 ── 여러 선택지 중 하나. 취소하면 null
type Choice = { value: string; label: string; detail?: string }
type Choosing = { title: string; choices: Choice[]; extra?: { label: string; run: () => void }; done: (value: string | null) => void }
let chooseNow = (_: Choosing) => {}
export const choose = (title: string, choices: Choice[], extra?: Choosing['extra']) =>
  new Promise<string | null>((done) => chooseNow({ title, choices, extra, done }))

function Choose() {
  const [state, setState] = useState<Choosing | null>(null)
  const [ref, open] = useOpener(setState)
  useEffect(() => { chooseNow = open })
  const pick = (value: string | null) => {
    const done = state?.done
    setState((s) => s && { ...s, done: () => {} }) // 닫힐 때 한 번 더 부르지 않게
    ref.current!.close()
    done?.(value)
  }
  return (
    <dialog id="choose" className="picker" ref={ref} aria-labelledby="choose-title" onClose={() => { focusTerminal(); state?.done(null) }}>
      <form method="dialog">
        <h2 id="choose-title">{state?.title}</h2>
        <ul>
          {state?.choices.map((c) => (
            <li key={c.value}><button type="button" onClick={() => pick(c.value)}><span>{c.label}</span>{c.detail && <small>{c.detail}</small>}</button></li>
          ))}
        </ul>
        <div className="actions">
          {state?.extra && <button type="button" onClick={() => { const run = state.extra!.run; pick(null); run() }}>{state.extra.label}</button>}
          <button value="cancel">취소</button>
        </div>
      </form>
    </dialog>
  )
}

// ── 실행 위치 ── 원격 작업 공간(서버)의 세션을 돌릴 다른 컴퓨터를 더하고, 그 컴퓨터의 어느 작업 공간에서 돌릴지 고른다.
type RunnerItem = { host: string; name: string; dir: string | null; status: string }
let openRunnersNow = (_: string) => {}
export const openRunners = (folder: string) => openRunnersNow(folder)

function Runners() {
  const [folder, setFolder] = useState('')
  const [list, setList] = useState<{ self: string; runners: RunnerItem[] } | null>(null)
  const [picking, setPicking] = useState<{ runner: RunnerItem; spaces: Space[] | null } | null>(null)
  const [target, setTarget] = useState('')
  const [name, setName] = useState('데스크톱')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ref, open] = useOpener((dir: string) => { setFolder(dir); setList(null); setPicking(null); setTarget(''); setError(''); setBusy(false) })
  const on = (dir = folder) => apiIn(dir)
  const reload = (dir = folder) => on(dir).runners('list').then(setList, (err: unknown) => setError(errorText(err)))
  useEffect(() => { openRunnersNow = (dir) => { open(dir); reload(dir) } })
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try { await fn() } catch (err) { setError(errorText(err)) }
    setBusy(false)
    reload()
  }
  const pick = async (runner: RunnerItem) => {
    setPicking({ runner, spaces: null })
    setError('')
    try {
      setPicking({ runner, spaces: await on().runners('spaces', runner.host) })
    } catch (err) {
      setPicking({ runner, spaces: [] })
      setError(`${runner.name}의 작업 공간을 읽지 못했습니다: ${errorText(err)}`)
    }
  }
  const add = () => act(async () => {
    const host: string = await on().runners('add', target.trim(), name.trim())
    setTarget('')
    await pick({ host, name: name.trim(), dir: null, status: 'connecting' })
  })

  return (
    <dialog id="runners" className="picker" ref={ref} aria-labelledby="runners-title" onClose={() => { focusTerminal(); refreshSessions() }}>
      <form onSubmit={(e) => { e.preventDefault(); if (target.trim() && name.trim()) add() }}>
        <h2 id="runners-title">{picking ? `${picking.runner.name}의 어느 작업 공간에서 돌릴까요?` : '실행 위치'}</h2>
        {!picking && <p className="muted">이 작업 공간의 세션을 다른 컴퓨터에서 돌립니다. 카드와 대화 기록은 {list?.self ?? '작업 공간의 컴퓨터'}에 남습니다.</p>}
        {!picking && (
          <ul>
            {list === null && <li className="muted">읽는 중…</li>}
            {list?.runners.map((r) => (
              <li key={r.host}>
                <button type="button" className={r.status === 'connected' ? '' : 'offline'} onClick={() => pick(r)} title={r.host}>
                  <span>{r.name}</span><small>{r.dir ? hostPath(r.dir) : '연결 안 함'}{r.status === 'connected' ? '' : ' · 꺼짐'}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {!picking && (
          <>
            <label htmlFor="runner-target">컴퓨터 더하기</label>
            <div className="remote-host">
              <input id="runner-target" placeholder="Tailscale 기기 이름 또는 연결 코드" spellCheck={false} autoComplete="off" value={target} onChange={(e) => setTarget(e.target.value)} />
              <input id="runner-name" aria-label="부를 이름" placeholder="이름" spellCheck={false} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: '0 0 110px' }} />
              <button disabled={busy || !target.trim() || !name.trim()}>{busy ? '더하는 중…' : '더하기'}</button>
            </div>
          </>
        )}
        {picking && (
          <ul>
            {picking.spaces === null && <li className="muted">작업 공간을 읽는 중…</li>}
            {picking.spaces?.length === 0 && !error && <li className="muted">그 컴퓨터가 공유한 작업 공간이 없습니다. 그 컴퓨터의 Miller Code에서 같은 저장소 폴더를 ‘원격 공유’하세요.</li>}
            {picking.spaces?.map((space) => (
              <li key={space.path}>
                <button type="button" disabled={busy} onClick={() => act(async () => { await on().runners('link', picking.runner.host, space.path); setPicking(null) })} title={hostPath(space.path)}>
                  <span>{space.path === picking.runner.dir ? '✓ ' : ''}{space.name}</span><small>{hostPath(space.path)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p id="runners-error" role="alert">{error}</p>
        <div className="actions">
          {picking && picking.runner.dir && <button type="button" disabled={busy} onClick={() => act(async () => { await on().runners('link', picking.runner.host, null); setPicking(null) })}>연결 끊기</button>}
          {picking && <button type="button" className="danger" disabled={busy} onClick={async () => {
            if (!await ask(`${picking.runner.name}을(를) 뺄까요?`, '보관한 카드와 기록은 남습니다.', '빼기')) return
            act(async () => { await on().runners('remove', picking.runner.host); setPicking(null) })
          }}>컴퓨터 빼기</button>}
          {picking && <button type="button" onClick={() => { setPicking(null); setError('') }}>뒤로</button>}
          <button type="button" onClick={() => ref.current!.close()}>닫기</button>
        </div>
      </form>
    </dialog>
  )
}
