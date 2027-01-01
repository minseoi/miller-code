// 오른쪽 사이드바의 변경 탭(스테이지·커밋·동기화)과 그래프 탭
import { useRef, useState } from 'react'
import type { ChangedFile, Commit, GitFile } from '../api'
import { stagePaths } from '../../../shared/git'
import { ask } from '../dialogs'
import type { Git } from './useGit'

const LANE = 12 // 그래프 한 칸의 너비
const ROW = 26 // style.css의 .commit 높이와 같아야 선이 이어진다
const LANE_COLORS = ['#eda65a', '#7cc08a', '#6ea8e0', '#c58be0', '#e07f7f', '#62c2c0']
const laneX = (lane: number) => lane * LANE + LANE / 2
const laneColor = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length]

const splitPath = (file: { path: string }) => {
  const slash = file.path.replace(/\/$/, '').lastIndexOf('/') + 1
  return [file.path.slice(slash), file.path.slice(0, slash)]
}

function FileLine({ file, state, children }: { file: { path: string; from?: string }; state: string; children?: React.ReactNode }) {
  const [name, dir] = splitPath(file)
  return (
    <span className="file-line" title={file.from ? `${file.from} → ${file.path}` : file.path}>
      <span className="file-name">{name}</span>
      <span className="file-dir">{dir}</span>
      {children /* 상태 글자 바로 왼쪽 */}
      <span className={`state state-${state}`}>{state}</span>
    </span>
  )
}

function RowAction({ label, text, onClick, disabled }: { label: string; text: string; onClick: () => void; disabled: boolean }) {
  return <button className="icon row-action" aria-label={label} title={label} onClick={onClick} disabled={disabled}>{text}</button>
}

function Group({ id, label, count, action, children }: { id: string; label: string; count: number; action: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <section id={`git-${id}-group`} hidden={id === 'staged' && !count}>
      <h3>
        <button className="group" aria-expanded={open} onClick={() => setOpen(!open)}>{label}<span id={`git-${id}-count`} className="count">{count}</span></button>
        {action}
      </h3>
      <ul id={`git-${id}`}>{children}</ul>
    </section>
  )
}

export function Changes({ git, shown }: { git: Git; shown: boolean }) {
  const { data, error, busy, run } = git
  const [message, setMessage] = useState('')
  const remoteMenu = useRef<HTMLDivElement>(null)
  const branchMenu = useRef<HTMLDivElement>(null)
  const [branch, setBranch] = useState('')
  const files = data?.files ?? []
  const staged = files.filter((f) => f.staged)
  const unstaged = files.filter((f) => f.unstaged)
  const commitAll = !staged.length // 스테이지한 게 없으면 모든 변경을 커밋한다
  const count = commitAll ? files.length : staged.length

  const remote = (action: string) => () => { remoteMenu.current?.hidePopover(); run(action) }
  const commit = async () => {
    const sent = message
    if (await run('commit', sent, commitAll)) setMessage((now) => (now === sent ? '' : now))
  }
  const discard = async (file: GitFile) => {
    const ok = await ask(`${splitPath(file)[0]}의 변경을 되돌릴까요?`, file.work === 'U' ? '새 파일은 휴지통으로 옮깁니다.' : '스테이지하지 않은 변경이 사라집니다.', '되돌리기')
    if (ok) run('discard', [file.path])
  }
  const change = (file: GitFile, isStaged: boolean) => (
    <li key={`${isStaged ? 's' : 'u'}:${file.path}`} data-key={`${isStaged ? 's' : 'u'}:${file.path}`}>
      <FileLine file={file} state={isStaged ? file.index : file.work}>
        <span className="row-actions">
          {isStaged
            ? <RowAction label="빼기" text="−" disabled={busy} onClick={() => run('unstage', stagePaths([file]))} />
            : <>
                {file.work !== 'C' && <RowAction label="되돌리기" text="↺" disabled={busy} onClick={() => discard(file)} />}
                <RowAction label="넣기" text="+" disabled={busy} onClick={() => run('stage', [file.path])} />
              </>}
        </span>
      </FileLine>
    </li>
  )

  return (
    <div id="git" role="tabpanel" aria-labelledby="git-tab" hidden={!shown}>
      <p id="git-error" role="alert" hidden={!error}>{error}</p>
      <div id="git-view" hidden={!data}>
        {data && (
          <>
            <div className="git-bar">
              <button id="git-branch" popoverTarget="branch-menu" title="브랜치" disabled={busy}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.5" /><circle cx="4.5" cy="12.5" r="1.5" /><circle cx="11.5" cy="5.5" r="1.5" /><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4" /></svg>
                <span id="git-branch-name">{data.branch === '(detached)' ? '브랜치 없음' : data.branch}</span>
              </button>
              <SyncButton upstream={data.upstream} ahead={data.ahead} behind={data.behind} disabled={busy} onRun={run} />
              <button id="git-actions" className="icon" popoverTarget="git-menu" aria-label="원격 작업" title="원격 작업" disabled={busy}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="13" cy="8" r="1.3" /></svg>
              </button>
            </div>
            <div className="git-commit">
              <textarea
                id="git-message" rows={1} placeholder="커밋 메시지" aria-label="커밋 메시지" disabled={busy}
                value={message} onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing && count && message.trim()) commit() }}
              />
              <button id="git-commit" className="primary" disabled={busy || !count || !message.trim()} onClick={commit}>{count ? `커밋 ${count}` : '커밋'}</button>
            </div>
            <div id="git-changes">
              <Group id="staged" label="스테이지됨" count={staged.length} action={<RowAction label="모두 빼기" text="−" disabled={busy} onClick={() => run('unstage', stagePaths(staged))} />}>
                {staged.map((f) => change(f, true))}
              </Group>
              <Group id="unstaged" label="변경" count={unstaged.length} action={<RowAction label="모두 넣기" text="+" disabled={busy} onClick={() => run('stage', unstaged.map((f) => f.path))} />}>
                {unstaged.map((f) => change(f, false))}
              </Group>
            </div>
          </>
        )}
      </div>
      <div id="git-menu" className="menu" popover="auto" ref={remoteMenu}>
        <button id="git-fetch" disabled={busy} onClick={remote('fetch')}>페치</button>
        <button id="git-pull" disabled={busy || !data?.upstream} onClick={remote('pull')}>풀</button>
        <button id="git-push" disabled={busy} onClick={remote('push')}>푸시</button>
      </div>
      <div id="branch-menu" className="menu" popover="auto" ref={branchMenu}>
        <div id="branch-list">
          {data && [...data.branches.local.map((name) => [name, 'switchTo']), ...data.branches.remote.map((name) => [name, 'switchToRemote'])].map(([name, action]) => (
            <button
              key={`${action}:${name}`} disabled={busy} aria-current={name === data.branch ? 'true' : undefined}
              onClick={() => { branchMenu.current?.hidePopover(); if (name !== data.branch) run(action, name) }}
            >{name}</button>
          ))}
        </div>
        <form id="branch-new" onSubmit={async (e) => {
          e.preventDefault()
          if (!branch.trim()) return
          branchMenu.current?.hidePopover()
          if (await run('createBranch', branch.trim())) setBranch('')
        }}>
          <input id="branch-name" placeholder="새 브랜치" aria-label="새 브랜치 이름" spellCheck={false} autoComplete="off" disabled={busy} value={branch} onChange={(e) => setBranch(e.target.value)} />
          <button disabled={busy}>만들기</button>
        </form>
      </div>
    </div>
  )
}

// 누르면 무엇을 하는지 이름에 그대로 적는다(점 세 개 메뉴의 페치·풀·푸시와 같은 말). 받을 것 ↓, 보낼 것 ↑.
function SyncButton({ upstream, ahead, behind, disabled, onRun }: { upstream: string | null; ahead: number; behind: number; disabled: boolean; onRun: (action: string) => void }) {
  const [action, label, title] = !upstream ? ['push', '푸시', '이 브랜치를 원격 저장소에 새로 만들어 올립니다 (git push -u)']
    : behind && ahead ? ['sync', '풀·푸시', `${upstream}에서 커밋 ${behind}개를 받고, 내 커밋 ${ahead}개를 올립니다 (git pull 후 git push)`]
    : behind ? ['pull', '풀', `${upstream}에서 커밋 ${behind}개를 받습니다 (git pull)`]
    : ahead ? ['push', '푸시', `내 커밋 ${ahead}개를 ${upstream}에 올립니다 (git push)`]
    : ['fetch', '페치', `${upstream}에 새 커밋이 있는지 확인만 합니다. 받거나 올리지 않습니다 (git fetch)`]
  return (
    <button id="git-sync" data-action={action} title={title} aria-label={title} disabled={disabled} onClick={() => onRun(action)}>
      {label}
      {!!behind && <span>↓{behind}</span>}
      {!!ahead && <span>↑{ahead}</span>}
    </button>
  )
}

const clockFormat = new Intl.DateTimeFormat('ko', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const dayFormat = new Intl.DateTimeFormat('ko', { month: 'numeric', day: 'numeric' })
const yearFormat = new Intl.DateTimeFormat('ko', { year: 'numeric', month: 'numeric', day: 'numeric' })

// 오늘은 시각, 일주일 안은 어제·n일 전, 올해는 월일, 그 전은 연월일
function shortTime(time: number) {
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((day(Date.now()) - day(time)) / 86400000)
  if (days <= 0) return clockFormat.format(time)
  if (days === 1) return '어제'
  if (days < 7) return `${days}일 전`
  return (new Date(time).getFullYear() === new Date().getFullYear() ? dayFormat : yearFormat).format(time)
}

export function Graph({ git, shown }: { git: Git; shown: boolean }) {
  const commits = git.data?.commits ?? []
  const lanes = Math.max(1, ...commits.map((c) => Math.max(c.column, ...c.top, ...c.pass, ...c.bottom, c.stub ?? 0) + 1))
  return (
    <div id="graph" role="tabpanel" aria-labelledby="graph-tab" hidden={!shown}>
      <label id="graph-all"><input type="checkbox" checked={git.all} onChange={(e) => git.setAll(e.currentTarget.checked)} />모든 브랜치</label>
      <ol id="git-commits" style={{ '--graph': `${lanes * LANE}px` } as React.CSSProperties}>
        {commits.flatMap((c, i) => [
          <CommitRow key={c.hash} commit={c} first={i === 0} lanes={lanes} open={c.hash === git.openCommit} onToggle={() => git.toggleCommit(c.hash)} />,
          ...(c.hash === git.openCommit ? [<CommitFiles key={`${c.hash}:files`} commit={c} lanes={lanes} files={git.commitFiles.get(c.hash)} />] : []),
        ])}
      </ol>
      <button id="git-more" hidden={!git.data?.more} onClick={git.more}>더 보기</button>
    </div>
  )
}

function CommitRow({ commit, first, lanes, open, onToggle }: { commit: Commit; first: boolean; lanes: number; open: boolean; onToggle: () => void }) {
  const middle = ROW / 2
  const line = (from: number, y1: number, to: number, y2: number, lane: number, key: string, dash = false) => (
    <path key={key} d={`M${laneX(from)} ${y1}C${laneX(from)} ${(y1 + y2) / 2} ${laneX(to)} ${(y1 + y2) / 2} ${laneX(to)} ${y2}`} stroke={laneColor(lane)} strokeDasharray={dash ? '3 3' : undefined} />
  )
  // main 끝보다 위쪽의 맨 왼쪽 줄은 커밋이 없는 자리라 점선이다. 첫 줄에서는 최신 커밋의 점 높이에서 시작한다.
  const dash = (lane: number) => commit.dashed && lane === 0
  return (
    <li>
      <button
        className="commit" aria-expanded={open} onClick={onToggle}
        title={`${commit.hash.slice(0, 7)}  ${commit.subject}\n${commit.author} · ${yearFormat.format(commit.time)} ${clockFormat.format(commit.time)}`}
      >
        <svg width={lanes * LANE} height={ROW} aria-hidden="true">
          {commit.pass.map((lane) => line(lane, first ? middle : 0, lane, ROW, lane, `p${lane}`, dash(lane)))}
          {commit.top.map((lane) => line(lane, 0, commit.column, middle, lane, `t${lane}`, dash(lane)))}
          {commit.bottom.map((lane) => line(commit.column, middle, lane, ROW, lane, `b${lane}`))}
          {commit.stub !== null && <>
            {line(commit.column, middle, commit.stub, 4, commit.stub, 'stub')}
            <circle cx={laneX(commit.stub)} cy={4} r={2.5} stroke={laneColor(commit.stub)} />
          </>}
          <circle cx={laneX(commit.column)} cy={middle} r={3.5} fill={laneColor(commit.column)} />
        </svg>
        <span className="commit-subject">{commit.subject}</span>
        <span className="refs">
          {commit.refs.map((ref) => (
            <span key={ref} className={ref.startsWith('HEAD') ? 'ref head' : ref.startsWith('tag: ') ? 'ref tag' : 'ref'}>{ref.replace('HEAD -> ', '').replace('tag: ', '')}</span>
          ))}
        </span>
        <span className="commit-author">{commit.author}</span>
        <time className="commit-time">{shortTime(commit.time)}</time>
      </button>
    </li>
  )
}

// 펼친 커밋 아래 바뀐 파일. 왼쪽에는 이어지는 선을 세로로 늘여 그린다.
function CommitFiles({ commit, lanes, files }: { commit: Commit; lanes: number; files?: ChangedFile[] | { error: string } }) {
  const through = [...new Set([...commit.pass, ...commit.bottom])]
  return (
    <li className="commit-files">
      <svg width={lanes * LANE} viewBox={`0 0 ${lanes * LANE} 1`} preserveAspectRatio="none" aria-hidden="true">
        {/* 늘어나는 칸이라 점선 대신 흐리게 그린다 */}
        {through.map((lane) => <path key={lane} d={`M${laneX(lane)} 0V1`} stroke={laneColor(lane)} strokeOpacity={commit.dashed && lane === 0 && commit.column !== 0 ? 0.4 : undefined} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <ul>
        {!files ? <li className="muted">…</li>
          : 'error' in files ? <li className="error">{files.error}</li>
          : files.map((f) => <li key={f.path}><FileLine file={f} state={f.state} /></li>)}
      </ul>
    </li>
  )
}
