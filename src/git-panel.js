// 오른쪽 사이드바의 변경 탭(스테이지·커밋·동기화)과 그래프 탭

const COMMITS_STEP = 200
const LANE = 12 // 그래프 한 칸의 너비
const ROW = 26 // style.css의 .commit 높이와 같아야 선이 이어진다
const LANE_COLORS = ['#e2a65a', '#7cc08a', '#6ea8e0', '#c58be0', '#e07f7f', '#62c2c0']
let gitData = null
let gitLimit = COMMITS_STEP
let gitBusy = false
let gitRequest = 0
let gitFolder = null
let gitLoadFailed = false
let gitHidTab = false // 저장소가 아니라서 변경·그래프 탭에서 파일 탭으로 옮겼는지
let openCommit = null // 그래프에서 펼친 커밋 해시
const commitFiles = new Map() // 해시 → 바뀐 파일 목록, 또는 { error }

async function refreshGit() {
  if ($('right').hidden || $('workspace').hidden || gitBusy) return
  if (gitFolder !== currentFolder) {
    gitFolder = currentFolder
    gitLimit = COMMITS_STEP
    openCommit = null
    commitFiles.clear()
    showGitError('')
  }
  const current = ++gitRequest
  const { value, error } = await millerCode.git('load', gitLimit)
  if (current !== gitRequest || gitBusy) return // 더 최근 요청이 있거나 작업 중에 읽은 오래된 상태
  if (error) {
    gitLoadFailed = true
    return showGitError(error)
  }
  if (gitLoadFailed) showGitError('')
  gitLoadFailed = false
  if (JSON.stringify(value) === JSON.stringify(gitData)) return
  gitData = value
  renderGit()
}

// 작업이 끝날 때까지 다른 버튼을 막고, 끝나면 성공이든 실패든 다시 읽는다. 성공하면 true
async function gitDo(action, ...args) {
  if (gitBusy) return false
  gitBusy = true
  showGitError('')
  updateGitButtons()
  const { error } = await millerCode.git(action, ...args)
  gitBusy = false
  await refreshGit()
  updateGitButtons()
  if (error) showGitError(error)
  return !error
}

function showGitError(message) {
  $('git-error').textContent = message
  $('git-error').hidden = !message
}

// 스테이지한 게 없으면 모든 변경을 커밋한다
const commitAll = () => !gitData.files.some((f) => f.staged)

function updateGitButtons() {
  if (!gitData) return
  for (const control of $('git').querySelectorAll('button, textarea, input')) control.disabled = gitBusy
  const count = commitAll() ? gitData.files.length : gitData.files.filter((f) => f.staged).length
  $('git-commit').textContent = count ? `커밋 ${count}` : '커밋'
  $('git-commit').disabled = gitBusy || !count || !$('git-message').value.trim()
  $('git-pull').disabled = gitBusy || !gitData.upstream
}

function renderGit() {
  // 저장소가 아니면 변경·그래프 탭을 숨긴다
  const repo = !!gitData
  $('git-tab').hidden = $('graph-tab').hidden = !repo
  if (!repo && $('files').hidden) {
    gitHidTab = true
    showRightTab('files', false) // 고른 탭은 기억해 두었다가 저장소로 돌아오면 다시 연다
  } else if (repo && gitHidTab) {
    gitHidTab = false
    if (!$('files').hidden) showRightTab(localStorage.getItem('rightTab'), false)
  }
  $('git-view').hidden = !repo
  if (!repo) return
  const { branch, upstream, ahead, behind, files, commits } = gitData
  $('git-branch-name').textContent = branch === '(detached)' ? '브랜치 없음' : branch
  renderSync(upstream, ahead, behind)

  const staged = files.filter((f) => f.staged)
  const unstaged = files.filter((f) => f.unstaged)
  const focused = document.activeElement?.closest('#git-changes li')?.dataset.key
  $('git-staged-group').hidden = !staged.length
  $('git-staged-count').textContent = staged.length
  $('git-unstaged-count').textContent = unstaged.length
  $('git-staged').replaceChildren(...staged.map((f) => renderChange(f, true)))
  $('git-unstaged').replaceChildren(...unstaged.map((f) => renderChange(f, false)))
  if (focused) $('git-changes').querySelector(`li[data-key="${CSS.escape(focused)}"] button`)?.focus()

  renderCommits(commits)
  $('git-more').hidden = !gitData.more
  renderBranches()
  updateGitButtons()
}

function renderSync(upstream, ahead, behind) {
  const button = $('git-sync')
  if (!upstream) {
    button.textContent = '올리기'
    button.title = '이 브랜치를 원격 저장소에 올립니다'
    return button.setAttribute('aria-label', button.title)
  }
  const icon = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M13 6.5A5 5 0 0 0 3.6 4.5M3 9.5a5 5 0 0 0 9.4 2"/><path d="M3.5 2v2.7h2.7M12.5 14v-2.7H9.8"/></svg>'
  button.innerHTML = icon
  if (behind) button.append(el('span', '', `↓${behind}`))
  if (ahead) button.append(el('span', '', `↑${ahead}`))
  button.title = behind || ahead ? `${upstream}와 동기화` : `${upstream}에서 새 커밋 확인`
  button.setAttribute('aria-label', button.title)
}

const splitPath = (file) => {
  const slash = file.path.replace(/\/$/, '').lastIndexOf('/') + 1
  return [file.path.slice(slash), file.path.slice(0, slash)]
}

function fileLine(file, state) {
  const [name, dir] = splitPath(file)
  const line = el('span', 'file-line')
  line.title = file.from ? `${file.from} → ${file.path}` : file.path
  line.append(el('span', 'file-name', name), el('span', 'file-dir', dir), el('span', `state state-${state}`, state))
  return line
}

const actionButton = (label, text, onclick) => {
  const button = el('button', 'icon row-action', text)
  button.setAttribute('aria-label', label)
  button.title = label
  button.onclick = onclick
  return button
}

const stagePaths = (files) => files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path]))

// 한 파일이 일부만 스테이지되면 두 묶음에 모두 나온다
function renderChange(file, staged) {
  const item = el('li')
  item.dataset.key = `${staged ? 's' : 'u'}:${file.path}`
  const actions = el('span', 'row-actions')
  if (staged) actions.append(actionButton('빼기', '−', () => gitDo('unstage', stagePaths([file]))))
  else {
    if (file.work !== 'C') actions.append(actionButton('되돌리기', '↺', () => discardChange(file)))
    actions.append(actionButton('넣기', '+', () => gitDo('stage', [file.path])))
  }
  const line = fileLine(file, staged ? file.index : file.work)
  line.insertBefore(actions, line.lastChild) // 상태 글자 바로 왼쪽
  item.append(line)
  return item
}

async function discardChange(file) {
  const created = file.work === 'U'
  const ok = await ask(`${splitPath(file)[0]}의 변경을 되돌릴까요?`, created ? '새 파일은 휴지통으로 옮깁니다.' : '스테이지하지 않은 변경이 사라집니다.', '되돌리기')
  if (ok) gitDo('discard', [file.path])
}

function graphSvg(lanes, height, draw) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('width', lanes * LANE)
  svg.setAttribute('height', height)
  svg.setAttribute('aria-hidden', 'true')
  const shape = (name, attributes) => {
    const node = document.createElementNS(svg.namespaceURI, name)
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
    svg.append(node)
  }
  draw(shape, (lane) => lane * LANE + LANE / 2, (lane) => LANE_COLORS[lane % LANE_COLORS.length])
  return svg
}

function renderCommits(commits) {
  const lanes = Math.max(1, ...commits.map((c) => Math.max(c.column, ...c.top, ...c.pass, ...c.bottom) + 1))
  $('git-commits').style.setProperty('--graph', `${lanes * LANE}px`)
  $('git-commits').replaceChildren(...commits.flatMap((c) => {
    const rows = [renderCommit(c, lanes)]
    if (c.hash === openCommit) rows.push(renderCommitFiles(c, lanes))
    return rows
  }))
}

function renderCommit(commit, lanes) {
  const middle = ROW / 2
  const svg = graphSvg(lanes, ROW, (shape, x, color) => {
    const line = (from, y1, to, y2, lane) => shape('path', {
      d: `M${x(from)} ${y1}C${x(from)} ${(y1 + y2) / 2} ${x(to)} ${(y1 + y2) / 2} ${x(to)} ${y2}`,
      stroke: color(lane),
    })
    for (const lane of commit.pass) line(lane, 0, lane, ROW, lane)
    for (const lane of commit.top) line(lane, 0, commit.column, middle, lane)
    for (const lane of commit.bottom) line(commit.column, middle, lane, ROW, lane)
    shape('circle', { cx: x(commit.column), cy: middle, r: 3.5, fill: color(commit.column) })
  })
  const refs = el('span', 'refs')
  for (const ref of commit.refs) {
    const tag = ref.startsWith('tag: ')
    refs.append(el('span', ref.startsWith('HEAD') ? 'ref head' : tag ? 'ref tag' : 'ref', ref.replace('HEAD -> ', '').replace('tag: ', '')))
  }
  const row = el('button', 'commit')
  row.setAttribute('aria-expanded', commit.hash === openCommit)
  row.title = `${commit.hash.slice(0, 7)}  ${commit.subject}\n${commit.author} · ${yearFormat.format(commit.time)} ${clockFormat.format(commit.time)}`
  row.append(svg, el('span', 'commit-subject', commit.subject), refs, el('span', 'commit-author', commit.author), el('time', 'commit-time', shortTime(commit.time)))
  row.onclick = () => toggleCommit(commit.hash)
  const item = el('li')
  item.append(row)
  return item
}

// 펼친 커밋 아래 바뀐 파일. 왼쪽에는 이어지는 선을 세로로 늘여 그린다.
function renderCommitFiles(commit, lanes) {
  const item = el('li', 'commit-files')
  const through = [...new Set([...commit.pass, ...commit.bottom])]
  const svg = graphSvg(lanes, 1, (shape, x, color) => {
    for (const lane of through) shape('path', { d: `M${x(lane)} 0V1`, stroke: color(lane), 'vector-effect': 'non-scaling-stroke' })
  })
  svg.setAttribute('viewBox', `0 0 ${lanes * LANE} 1`)
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.removeAttribute('height')
  const files = commitFiles.get(commit.hash)
  const list = el('ul')
  if (!files) list.append(el('li', 'muted', '…'))
  else if (files.error) list.append(el('li', 'error', files.error))
  else list.append(...files.map((f) => {
    const li = el('li')
    li.append(fileLine(f, f.state))
    return li
  }))
  item.append(svg, list)
  return item
}

async function toggleCommit(hash) {
  openCommit = openCommit === hash ? null : hash
  renderCommits(gitData.commits)
  if (!openCommit || commitFiles.has(hash)) return
  const { value, error } = await millerCode.git('commitFiles', hash)
  commitFiles.set(hash, error ? { error } : value)
  if (openCommit === hash) renderCommits(gitData.commits)
}

const clockFormat = new Intl.DateTimeFormat('ko', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const dayFormat = new Intl.DateTimeFormat('ko', { month: 'numeric', day: 'numeric' })
const yearFormat = new Intl.DateTimeFormat('ko', { year: 'numeric', month: 'numeric', day: 'numeric' })

// 오늘은 시각, 일주일 안은 어제·n일 전, 올해는 월일, 그 전은 연월일
function shortTime(time) {
  const day = (t) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((day(Date.now()) - day(time)) / 86400000)
  if (days <= 0) return clockFormat.format(time)
  if (days === 1) return '어제'
  if (days < 7) return `${days}일 전`
  return (new Date(time).getFullYear() === new Date().getFullYear() ? dayFormat : yearFormat).format(time)
}

function renderBranches() {
  const option = (name, action) => {
    const button = el('button', '', name)
    if (name === gitData.branch) button.setAttribute('aria-current', 'true')
    button.onclick = () => {
      $('branch-menu').hidePopover()
      if (name !== gitData.branch) gitDo(action, name)
    }
    return button
  }
  $('branch-list').replaceChildren(
    ...gitData.branches.local.map((name) => option(name, 'switchTo')),
    ...gitData.branches.remote.map((name) => option(name, 'switchToRemote')),
  )
}

for (const group of document.querySelectorAll('#git-changes .group')) {
  group.onclick = () => group.setAttribute('aria-expanded', group.getAttribute('aria-expanded') === 'false')
}
const remote = (action) => () => { $('git-menu').hidePopover(); gitDo(action) }
$('git-fetch').onclick = remote('fetch')
$('git-pull').onclick = remote('pull')
$('git-push').onclick = remote('push')
$('git-sync').onclick = () => gitDo('sync')
$('git-stage-all').onclick = () => gitDo('stage', gitData.files.filter((f) => f.unstaged).map((f) => f.path))
$('git-unstage-all').onclick = () => gitDo('unstage', stagePaths(gitData.files.filter((f) => f.staged)))
$('git-message').oninput = updateGitButtons
$('git-message').onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) $('git-commit').click() }
$('git-commit').onclick = async () => {
  const message = $('git-message').value
  if (!await gitDo('commit', message, commitAll())) return
  if ($('git-message').value === message) $('git-message').value = ''
  updateGitButtons()
}
$('git-more').onclick = () => { gitLimit += COMMITS_STEP; refreshGit() }
$('branch-new').onsubmit = async (e) => {
  e.preventDefault()
  const name = $('branch-name').value.trim()
  if (!name) return
  $('branch-menu').hidePopover()
  if (await gitDo('createBranch', name)) $('branch-name').value = ''
}
setInterval(refreshGit, 5000)
addEventListener('focus', refreshGit)
