// 대화상자: 확인, 설정, 저장
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api } from './api'
import { expose, legacy, type LegacyTab } from './legacy'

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
expose({ ask })

function Confirm() {
  const [question, setQuestion] = useState<Question | null>(null)
  const [ref, open] = useOpener(setQuestion)
  useEffect(() => { askNow = open })
  const close = () => {
    legacy.focusTerminal()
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
  float: legacy.floatEnabled(),
  theme: localStorage.getItem('theme') ?? 'system',
  remote: remoteEnabled(),
})

let openSettingsNow = () => {}
expose({ openSettings: () => openSettingsNow() })

function Settings() {
  const [page, setPage] = useState<(typeof PAGES)[number][0]>('agent')
  const [values, setValues] = useState(current)
  const [status, setStatus] = useState<RemoteStatus>(null)
  const [ref, open] = useOpener((value: Values) => { setPage('agent'); setValues(value) })
  const set = (change: Partial<Values>) => setValues({ ...values, ...change })
  const applyRemote = async () => setStatus(await api.setRemote(remoteEnabled()))

  useEffect(() => { openSettingsNow = () => open(current()) })
  useEffect(() => { applyRemote() }, [])

  const close = () => {
    if (ref.current!.returnValue === 'save') {
      localStorage.setItem('claudeProgram', values.program.trim())
      if (values.float !== legacy.floatEnabled()) legacy.enableFloat(values.float)
      localStorage.setItem('theme', values.theme)
      api.setTheme(values.theme) // 창 테두리와 기본 대화상자 색
      applyTheme()
      if (values.remote !== remoteEnabled()) {
        localStorage.setItem('remoteEnabled', values.remote ? '1' : '0')
        applyRemote()
      }
    }
    legacy.focusTerminal()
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
          <label className="switch">휴대폰 원격 접속<input id="remote-enabled" type="checkbox" role="switch" checked={values.remote} onChange={(e) => set({ remote: e.target.checked })} /></label>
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

type Saving = { t: LegacyTab; dir: string; name: string; error: string; force: boolean }
let openSaveNow = (_: Saving) => {}
expose({ openSave: (t: LegacyTab, error = '') => openSaveNow({ t, dir: t.folder, name: /\.\w+$/.test(t.name) ? t.name : `${t.name}.md`, error, force: false }) })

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
    const result = await api.saveDocument({ dir, name, content, base: null, force })
    if (!live.current) return
    if (result.conflict) return update({ error: '같은 이름의 파일이 있습니다', force: true })
    if (result.error) return update({ error: result.error })
    legacy.wasSaved(t, content, result)
    ref.current!.close()
  }

  return (
    <dialog id="save" ref={ref} aria-labelledby="save-title" onClose={() => { setSaving(null); legacy.focusTerminal() }}>
      <form id="save-form" onSubmit={submit}>
        <h2 id="save-title">저장</h2>
        <label htmlFor="save-name">파일 이름</label>
        <input id="save-name" ref={name} spellCheck={false} autoComplete="off" value={saving?.name ?? ''} onChange={(e) => update({ name: e.target.value })} />
        <label htmlFor="save-pick">저장 위치</label>
        <div className="save-place"><span id="save-dir" title={saving?.dir}>{saving?.dir}</span><button id="save-pick" type="button" onClick={pick}>변경</button></div>
        <p id="save-error" role="alert">{saving?.error}</p>
        <div className="actions">
          <button type="button" id="save-cancel" onClick={() => ref.current!.close()}>취소</button>
          <button id="save-ok" className="primary">{saving?.force ? '덮어쓰기' : '확인'}</button>
        </div>
      </form>
    </dialog>
  )
}

export function Dialogs() {
  return <><Confirm /><Settings /><Save /></>
}
