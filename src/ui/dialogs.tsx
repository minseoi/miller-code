// 대화상자: 확인, 설정, 저장, 원격 작업 공간 추가
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api, apiIn, errorText, hostOf, hostPath, isRemote, type Device, type RelayInfo, type Space } from './api'
import { LIMIT_NAMES, LOGIN_STEPS, resetText, SWITCH_NOTE, type ClaudeAccount, type ClaudeAccounts, type ClaudeLogin } from '../../shared/claude'
import { enableFloat, floatEnabled, focusTerminal, wasSaved, type Tab } from './workspace'
import { connectHost, connectedHosts, forgetHost, getState, refreshSessions, useStore, type ConnectedHost } from './left/store'
const getSpaces = () => getState().spaces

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

// 설정은 휴대폰 앱처럼 묶음(연결 / 앱 / 정보)으로 나누고, 바꾸는 즉시 적용한다(저장 버튼 없음).
// 선 아이콘은 Heroicons 2(MIT)로 휴대폰 설정과 같다.
type Page = 'hosts' | 'remote' | 'claude' | 'agent' | 'look' | 'lab' | 'about'
const ICONS: Record<Page, string> = {
  // 원격 접속(이 컴퓨터에 들어오는 접속)은 신호, 연결한 컴퓨터는 모니터
  remote: 'M9.348 14.652a3.75 3.75 0 0 1 0-5.304m5.304 0a3.75 3.75 0 0 1 0 5.304m-7.425 2.121a6.75 6.75 0 0 1 0-9.546m9.546 0a6.75 6.75 0 0 1 0 9.546M5.106 18.894c-3.808-3.807-3.808-9.98 0-13.788m13.788 0c3.808 3.807 3.808 9.98 0 13.788M12 12h.008v.008H12V12Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z',
  hosts: 'M9 17.25v1.007a3 3 0 0 1-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0 1 15 18.257V17.25m6-12V15a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 15V5.25m18 0A2.25 2.25 0 0 0 18.75 3H5.25A2.25 2.25 0 0 0 3 5.25m18 0V12a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 12V5.25',
  claude: 'M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09Z',
  agent: 'm6.75 7.5 3 2.25-3 2.25m4.5 0h3m-9 8.25h13.5A2.25 2.25 0 0 0 21 18V6a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 6v12a2.25 2.25 0 0 0 2.25 2.25Z',
  look: 'M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z',
  lab: 'M9.75 3.104v5.714a2.25 2.25 0 0 1-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 0 1 4.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0 1 12 15a9.065 9.065 0 0 0-6.23-.693L5 14.5m14.8.8 1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0 1 12 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5',
  about: 'm11.25 11.25.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z',
}
const GROUPS: readonly (readonly [string, readonly (readonly [Page, string])[]])[] = [
  ['연결', [['hosts', '컴퓨터'], ['remote', '원격 접속'], ['claude', 'Claude 계정']]],
  ['앱', [['agent', 'Claude 실행'], ['look', '테마'], ['lab', '실험실']]],
  ['정보', [['about', '버전']]],
]
const THEME_NAMES = [['system', '시스템'], ['dark', '다크'], ['light', '라이트']] as const

let openSettingsNow = () => {}
export const openSettings = () => openSettingsNow()

function Icon({ page }: { page: Page }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[page]} /></svg>
}

function saveProgram(program: string) {
  localStorage.setItem('claudeProgram', program.trim())
  api.setHost({ claudeProgram: program.trim() || 'claude' }) // 원격 기기가 새 Claude를 켤 때도 같은 프로그램을 쓴다
}

function Settings() {
  const [page, setPage] = useState<Page>('remote')
  const [program, setProgram] = useState('')
  const [theme, setTheme] = useState('system')
  const [float, setFloat] = useState(false)
  const [remote, setRemote] = useState(false)
  const [port, setPort] = useState('443')
  const [status, setStatus] = useState<RemoteStatus>(null)
  const [version, setVersion] = useState('')
  const [ref, open] = useOpener((_: null) => {
    setProgram(localStorage.getItem('claudeProgram') || 'claude')
    setTheme(localStorage.getItem('theme') ?? 'system')
    setFloat(floatEnabled())
    setRemote(remoteEnabled())
    setPort(String(hostPort))
  })
  const applyRemote = async () => setStatus(await api.setRemote(remoteEnabled()))

  useEffect(() => {
    openSettingsNow = () => {
      open(null)
      // 그사이 tailscale serve를 켰을 수 있으니 열 때마다 상태를 다시 본다
      api.getHost().then((host: { httpsPort?: number }) => {
        hostPort = host.httpsPort ?? 443
        setPort(String(hostPort))
        if (remoteEnabled()) applyRemote()
      })
    }
  })
  useEffect(() => {
    applyRemote()
    api.setHost({ claudeProgram: localStorage.getItem('claudeProgram') || 'claude' })
    api.appVersion().then(setVersion, () => {})
  }, [])

  const changeTheme = (value: string) => {
    setTheme(value)
    localStorage.setItem('theme', value)
    api.setTheme(value) // 창 테두리와 기본 대화상자 색
    applyTheme()
  }
  const changeFloat = (on: boolean) => { setFloat(on); if (on !== floatEnabled()) enableFloat(on) }
  const changeRemote = (on: boolean) => { setRemote(on); localStorage.setItem('remoteEnabled', on ? '1' : '0'); applyRemote() }
  const commitPort = () => {
    if (!validPort(port) || +port === hostPort) return setPort(String(hostPort))
    hostPort = +port
    Promise.resolve(api.setHost({ httpsPort: hostPort })).then(() => { if (remoteEnabled()) applyRemote() })
  }
  const close = () => {
    if (program.trim() !== (localStorage.getItem('claudeProgram') || 'claude')) saveProgram(program)
    focusTerminal()
  }
  const title = GROUPS.flatMap(([, pages]) => pages).find(([name]) => name === page)?.[1]

  return (
    <dialog id="settings" ref={ref} aria-labelledby="settings-title" onClose={close}>
      <nav className="settings-side" role="tablist" aria-orientation="vertical">
        <h2 id="settings-title">설정</h2>
        {GROUPS.map(([group, pages]) => (
          <div key={group} className="settings-nav-group">
            <h3>{group}</h3>
            {pages.map(([name, label]) => (
              <button key={name} type="button" id={`${name}-tab`} role="tab" aria-controls={name} aria-selected={page === name} onClick={() => setPage(name)}>
                <Icon page={name} />{label}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="settings-main">
        <header className="settings-head">
          <h2>{title}</h2>
          <button type="button" id="settings-close" className="icon" aria-label="닫기" title="닫기" onClick={() => ref.current!.close()}>×</button>
        </header>
        <div className="settings-body">
          <div id="hosts" role="tabpanel" aria-labelledby="hosts-tab" hidden={page !== 'hosts'}>
            <HostsPage />
          </div>
          <div id="remote" role="tabpanel" aria-labelledby="remote-tab" hidden={page !== 'remote'}>
            <h4 className="settings-caption">Tailscale</h4>
            <div className="settings-group">
              <label className="settings-row switch">Tailscale로 원격 접속<input id="remote-enabled" type="checkbox" role="switch" checked={remote} onChange={(e) => changeRemote(e.target.checked)} /></label>
              <div className="settings-row">
                <label htmlFor="https-port">https 포트</label>
                <input id="https-port" inputMode="numeric" aria-invalid={!validPort(port)} value={port} onChange={(e) => setPort(e.target.value)} onBlur={commitPort} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
              </div>
            </div>
            <p className="settings-note">같은 tailnet의 기기(휴대폰 웹앱, 다른 컴퓨터)가 이 컴퓨터에 붙습니다. 443을 다른 서비스가 쓰고 있으면 8443처럼 다른 포트를 고르세요.</p>
            <p id="remote-status">{remote ? remoteText(status) : ''}</p>
            <RelaySettings visible={page === 'remote'} />
          </div>
          <div id="claude" role="tabpanel" aria-labelledby="claude-tab" hidden={page !== 'claude'}>
            <ClaudeAccounts visible={page === 'claude'} />
          </div>
          <div id="agent" role="tabpanel" aria-labelledby="agent-tab" hidden={page !== 'agent'}>
            <div className="settings-group">
              <div className="settings-row stacked">
                <label htmlFor="claude-program">Claude 프로그램</label>
                <input id="claude-program" placeholder="claude" spellCheck={false} autoComplete="off" value={program} onChange={(e) => setProgram(e.target.value)} onBlur={() => saveProgram(program)} />
              </div>
            </div>
            <p className="settings-note">새 Claude 세션을 켤 때 실행할 명령입니다. 원격 기기가 이 컴퓨터에서 세션을 켤 때도 같은 명령을 씁니다.</p>
          </div>
          <div id="look" role="tabpanel" aria-labelledby="look-tab" hidden={page !== 'look'}>
            <div className="settings-group" role="radiogroup" aria-label="테마">
              {THEME_NAMES.map(([value, label]) => (
                <label key={value} className="settings-row choice">
                  {label}<input type="radio" name="theme" value={value} checked={theme === value} onChange={() => changeTheme(value)} />
                </label>
              ))}
            </div>
            <p className="settings-note">시스템은 운영체제의 밝기 설정을 따릅니다.</p>
          </div>
          <div id="lab" role="tabpanel" aria-labelledby="lab-tab" hidden={page !== 'lab'}>
            <div className="settings-group">
              <label className="settings-row switch">플로팅 디스플레이<input id="float-enabled" type="checkbox" role="switch" checked={float} onChange={(e) => changeFloat(e.target.checked)} /></label>
            </div>
            <p className="settings-note">아직 다듬는 중인 기능입니다.</p>
          </div>
          <div id="about" role="tabpanel" aria-labelledby="about-tab" hidden={page !== 'about'}>
            <div className="settings-group">
              <div className="settings-row"><span>버전</span><span className="settings-value">{version || '…'}</span></div>
            </div>
            <p className="settings-note">새 버전이 나오면 왼쪽 아래 도움말(?) 메뉴에서 업데이트합니다.</p>
          </div>
        </div>
      </div>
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

// 설정 › 컴퓨터: 연결한 컴퓨터 목록(이름·연결 상태·주소)과 연결 끊기, 새 컴퓨터 연결(휴대폰 설정 › 컴퓨터와 같다)
function HostsPage() {
  const { hosts: status, spaces } = useStore()
  const list = connectedHosts()
  const forget = async (h: ConnectedHost, name: string) => {
    if (!await ask(`${name} 연결을 끊을까요?`, '그 컴퓨터의 작업 공간이 모두 목록에서 빠지고 탭이 닫힙니다. 터미널은 그 컴퓨터에서 계속 돕니다.', '끊기')) return
    forgetHost(h.host)
  }
  return (
    <>
      <div className="settings-group hosts-list">
        {list.map((h) => {
          const st = status[h.host]
          const name = h.name ?? st?.name ?? spaces.find((s) => isRemote(s.path) && hostOf(s.path) === h.host)?.host ?? h.host.split('.')[0]
          const on = st?.status === 'connected'
          const state = on ? (st?.via === 'relay' ? '릴레이로 연결됨' : '연결됨') : st?.status === 'disconnected' && st.error ? `끊김 · ${st.error}` : '연결하는 중…'
          return (
            <div key={h.host} className="settings-row host-row" data-host={h.host}>
              <div className="host-text">
                <span className="host-name">{name}</span>
                <small className={on ? 'host-state on' : st?.error ? 'host-state error' : 'host-state'}>{state} · {h.host.startsWith('relay:') ? '연결 코드로 등록' : h.host}</small>
              </div>
              <button type="button" className="host-forget" onClick={() => forget(h, name)}>연결 끊기</button>
            </div>
          )
        })}
        {!list.length && <div className="settings-row"><span className="muted">연결한 컴퓨터가 없습니다</span></div>}
        <button type="button" className="settings-row host-add" onClick={openRemoteSpace}>＋ 컴퓨터 연결…</button>
      </div>
      <p className="settings-note">연결한 컴퓨터가 공유한 작업 공간이 작업 공간 목록에 그 컴퓨터 묶음으로 뜹니다. 연결을 끊으면 목록에서 빠지고 탭이 닫히며, 그 컴퓨터의 터미널은 계속 돕니다.</p>
    </>
  )
}

// 컴퓨터마다의 Claude 계정: 이 컴퓨터, 그리고 연결한 컴퓨터마다 한 묶음. 원격 작업 공간의 Claude는 그 컴퓨터 계정으로 돌기 때문에
// 이 컴퓨터에 Claude를 로그인하지 않았어도 그 컴퓨터의 한도가 보여야 한다(휴대폰이 호스트 계정을 보여 주는 것과 같다).
type ClaudeCall = { account: () => Promise<ClaudeAccount>; accounts: (action: string, id?: string, code?: string) => Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const localClaude: ClaudeCall = { account: () => api.claudeAccount(), accounts: (action, id, code) => api.claudeAccounts(action, id, code) }
const hostClaude = (host: string): ClaudeCall => ({ account: () => api.hostClaude(host, 'claude:account'), accounts: (action, id, code) => api.hostClaude(host, 'claude:accounts', action, id, code) })

function ClaudeAccounts({ visible }: { visible: boolean }) {
  const { hosts } = useStore()
  const remote = connectedHosts()
  return (
    <>
      <ClaudeAccountView visible={visible} title="이 컴퓨터" claude={localClaude} />
      {remote.map((h) => (
        <ClaudeAccountView
          key={h.host}
          visible={visible}
          title={h.name ?? hosts[h.host]?.name ?? h.host.split('.')[0]}
          claude={hostClaude(h.host)}
          offline={hosts[h.host]?.status !== 'connected'}
        />
      ))}
      <p className="settings-note">{SWITCH_NOTE.replace('이 컴퓨터의', '그 컴퓨터의')}</p>
    </>
  )
}

// 한 컴퓨터의 Claude Code 계정과 남은 사용 한도. 볼 때마다 새로 읽는다(그 컴퓨터가 1분 동안 기억한다).
function ClaudeAccountView({ visible, title, claude, offline }: { visible: boolean; title: string; claude: ClaudeCall; offline?: boolean }) {
  const [info, setInfo] = useState<ClaudeAccount | null>(null)
  useEffect(() => {
    if (!visible || offline) return
    let live = true
    claude.account().then((next: ClaudeAccount) => { if (live) setInfo(next) }, (err: Error) => { if (live) setInfo({ account: null, usage: null, error: errorText(err) }) })
    return () => { live = false }
  }, [visible, offline]) // eslint-disable-line react-hooks/exhaustive-deps
  if (offline) return <div className="claude-account"><h3>{title}</h3><p className="muted">연결되면 그 컴퓨터의 Claude 계정이 보입니다</p></div>
  if (!info) return <p className="muted">읽는 중…</p>
  const { usage, error } = info
  return (
    <div className="claude-account">
      <AccountSwitcher visible={visible} title={title} claude={claude} usage={usage} onChanged={() => claude.account().then(setInfo, () => {})} />
      {error && <p className="claude-account-error">{error}</p>}
    </div>
  )
}

// 저장해 둔 Claude 계정들: 지금 계정 저장, 다른 계정으로 바꾸기, 지우기
function AccountSwitcher({ visible, title, claude, usage, onChanged }: { visible: boolean; title: string; claude: ClaudeCall; usage: ClaudeAccount['usage']; onChanged: () => void }) {
  const [list, setList] = useState<ClaudeAccounts | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [login, setLogin] = useState<ClaudeLogin | null>(null) // 진행 중인 계정 등록
  const [code, setCode] = useState('')
  useEffect(() => {
    if (!visible) return
    claude.accounts('list').then(setList, (err: Error) => setError(errorText(err)))
  }, [visible])
  const startLogin = async () => {
    setBusy('login')
    setError('')
    try {
      const next: ClaudeLogin = await claude.accounts('login')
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
      setList(await claude.accounts('login-code', login!.login, code))
      setLogin(null)
    } catch (err) {
      setError(errorText(err as Error))
      setLogin(null) // 실패한 로그인은 호스트가 정리한다. 다시 추가를 누른다
    } finally {
      setBusy('')
    }
  }
  const cancelLogin = () => { if (login) claude.accounts('login-cancel', login.login).catch(() => {}); setLogin(null) }
  const run = async (action: string, id?: string) => {
    setBusy(action + (id ?? ''))
    setError('')
    try {
      setList(await claude.accounts(action, id))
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
      <h3>{title}</h3>
      <ul role="radiogroup" aria-label={`${title}의 Claude 계정`}>
        {list.accounts.map((a) => (
          <li key={a.id}>
            <label>
              <input type="radio" name={`claude-account-${title}`} checked={a.current} disabled={!!busy} onChange={() => run('use', a.id)} />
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
      <h4 className="settings-caption">릴레이 <small className={`relay-state ${info?.status ?? ''}`}>{info ? RELAY_STATUS[info.status] : ''}</small></h4>
      <div className="settings-group">
        <div className="settings-row stacked">
          <label htmlFor="relay-url">릴레이 주소</label>
          <input id="relay-url" placeholder="https://relay.example.com" spellCheck={false} autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        <div className="settings-row stacked">
          <label htmlFor="relay-secret">릴레이 비밀값 (MILLER_RELAY_SECRET)</label>
          <div className="relay-row">
            <input id="relay-secret" type="password" placeholder={info?.hasSecret ? '저장됨 (바꿀 때만 입력)' : ''} autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <button type="button" id="relay-apply" disabled={!changed} onClick={apply}>{url.trim() || !info?.url ? '적용' : '끄기'}</button>
          </div>
        </div>
      </div>
      <p className="settings-note">Tailscale 없는 기기(휴대폰, 회사 PC)가 내 VPS의 릴레이를 거쳐 이 컴퓨터에 붙습니다. 내용은 종단 간 암호화되어 릴레이는 읽지 못합니다. 주소와 비밀값은 적용을 눌러야 바뀝니다.</p>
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
          <h4 className="settings-caption">연결한 기기</h4>
          <ul className="relay-devices settings-group">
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

// 다른 컴퓨터 연결: 주소나 연결 코드로 컴퓨터를 연결하면 그 컴퓨터가 공유한 작업 공간이 모두 목록에 뜬다.
// tailnet 기기를 훑지 않는다. 주소는 사용자가 적는다.
function RemoteSpace() {
  const [host, setHost] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [hosts, setHosts] = useState<ConnectedHost[]>([])
  const [ref, open] = useOpener((_: null) => { setHost(''); setError(''); setBusy(false); setHosts(connectedHosts()) })
  useEffect(() => { openRemoteNow = () => open(null) })
  const { spaces: listed, hosts: status } = useStore()
  const connect = async (target: string) => {
    if (!target.trim()) return
    setBusy(true)
    setError('')
    try {
      // 연결 코드면 먼저 이 컴퓨터를 그 호스트에 등록한다(릴레이를 거친다).
      const address = target.includes('miller1-') ? await api.pairHost(target.trim()) : target.trim()
      const connected: { host: string; name: string } = await api.connectHost(address)
      await connectHost(connected.host, connected.name)
      const shared = getSpaces().filter((s) => isRemote(s.path) && hostOf(s.path) === connected.host)
      setHost('')
      setHosts(connectedHosts())
      if (!shared.length) setError('연결했지만 이 컴퓨터가 공유한 작업 공간이 아직 없습니다. 그 컴퓨터에서 공유를 켜면 바로 목록에 뜹니다.')
    } catch (err) {
      setError(errorText(err))
    }
    setBusy(false)
  }
  const forget = async (h: ConnectedHost) => {
    if (!await ask(`${h.name ?? h.host} 연결을 끊을까요?`, '그 컴퓨터의 작업 공간이 목록에서 빠지고 탭이 닫힙니다. 터미널은 그 컴퓨터에서 계속 돕니다.', '연결 끊기')) return
    await forgetHost(h.host)
    setHosts(connectedHosts())
  }

  return (
    <dialog id="remote-space" ref={ref} aria-labelledby="remote-space-title" onClose={() => focusTerminal()}>
      <form onSubmit={(e) => { e.preventDefault(); connect(host) }}>
        <h2 id="remote-space-title">다른 컴퓨터</h2>
        <p className="muted">연결한 컴퓨터가 공유한 작업 공간이 모두 목록에 뜹니다. 그 컴퓨터에서 공유를 켜고 끄면 목록도 따라갑니다.</p>
        <ul className="remote-hosts">
          {!hosts.length && <li className="muted">연결한 컴퓨터가 없습니다.</li>}
          {hosts.map((h) => {
            const own = listed.filter((s) => isRemote(s.path) && hostOf(s.path) === h.host)
            const on = status[h.host]?.status === 'connected'
            return (
              // 줄은 정보만 보이고, 끊기는 끝의 버튼으로 한다(줄을 눌러 끊기지 않게).
              <li key={h.host} className="remote-host-row" title={h.host}>
                <span className="remote-host-name">{h.name ?? own[0]?.host ?? h.host.split('.')[0]}</span>
                <small>{own.length ? own.map((s) => s.name).join(', ') : '공유한 작업 공간 없음'}</small>
                <span className={on ? 'remote-host-state on' : 'remote-host-state'}>{on ? '연결됨' : '꺼짐'}</span>
                <button type="button" onClick={() => forget(h)}>연결 끊기</button>
              </li>
            )
          })}
        </ul>
        <label htmlFor="remote-host">컴퓨터 연결</label>
        <div className="remote-host">
          <input id="remote-host" placeholder="예: desktop 또는 miller1-…" aria-describedby="remote-host-hint" spellCheck={false} autoComplete="off" value={host} onChange={(e) => setHost(e.target.value)} />
          <button id="remote-find" className="primary" disabled={busy || !host.trim()}>{busy ? '연결하는 중…' : '연결'}</button>
        </div>
        <p id="remote-host-hint" className="muted">Tailscale 기기 이름이나 주소, 또는 그 컴퓨터의 설정에서 만든 연결 코드를 넣습니다.</p>
        <p id="remote-error" role="alert">{error}</p>
        <div className="actions">
          <button type="button" id="remote-cancel" onClick={() => ref.current!.close()}>닫기</button>
        </div>
      </form>
    </dialog>
  )
}

export function Dialogs() {
  return <><Confirm /><Settings /><Save /><RemoteSpace /><Choose /><Runners /><Diagnostics /></>
}

// ── 진단 기록 ── 문제를 알릴 때 붙여 넣을 상태 요약과 최근 경고·오류(휴대폰 설정 › 진단 기록과 같은 역할)
let diagNow = () => {}
export const openDiagnostics = () => diagNow()

function Diagnostics() {
  const [text, setText] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [ref, open] = useOpener((_: null) => { setText(null); setCopied(false) })
  const load = () => api.diag().then(setText, (err: Error) => setText(errorText(err)))
  useEffect(() => { diagNow = () => { open(null); load() } })
  const copy = () => navigator.clipboard.writeText(text ?? '').then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {})
  return (
    <dialog id="diagnostics" ref={ref} aria-labelledby="diagnostics-title" onClose={() => focusTerminal()}>
      <h2 id="diagnostics-title">진단 기록</h2>
      <p className="muted">문제를 알려 줄 때 복사해 붙여 넣으세요. 비밀값과 Claude 토큰은 담기지 않습니다.</p>
      <pre className="diag-log" tabIndex={0}>{text ?? '읽는 중…'}</pre>
      <div className="actions">
        <button type="button" onClick={() => api.clearDiag().then(load)}>기록 지우기</button>
        <span className="spacer" />
        <button type="button" onClick={() => ref.current!.close()}>닫기</button>
        <button type="button" className="primary" disabled={!text} onClick={copy}>{copied ? '복사했습니다' : '전체 복사'}</button>
      </div>
    </dialog>
  )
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
