// 오른쪽 사이드바의 Git 탭

const COMMITS_STEP = 200
const LANE = 12 // 그래프 한 칸의 너비
const ROW = 44 // style.css의 #git-commits li 높이와 같아야 선이 이어진다
const LANE_COLORS = ['#e2a65a', '#7cc08a', '#6ea8e0', '#c58be0', '#e07f7f', '#62c2c0']
let gitData = null
let gitLimit = COMMITS_STEP
let gitBusy = false
let gitRequest = 0
let gitFolder = null
let gitLoadFailed = false

async function refreshGit() {
  if ($('git').hidden || $('right').hidden || $('workspace').hidden || gitBusy) return
  if (gitFolder !== currentFolder) {
    gitFolder = currentFolder
    gitLimit = COMMITS_STEP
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

function updateGitButtons() {
  if (!gitData) return
  for (const control of $('git').querySelectorAll('button, input')) control.disabled = gitBusy
  $('git-commit').disabled = gitBusy || !$('git-message').value.trim() || !gitData.files.some((f) => f.staged)
  $('git-pull').disabled = gitBusy || !gitData.upstream
  $('git-all').disabled = gitBusy || !gitData.files.length
}

function renderGit() {
  $('git-none').hidden = !!gitData
  $('git-view').hidden = !gitData
  if (!gitData) return
  const { branch, ahead, behind, files, commits } = gitData
  $('git-branch-name').textContent = $('git-branch').title = branch === '(detached)' ? '브랜치 없음' : branch
  $('git-pull').textContent = behind ? `풀 ${behind}` : '풀'
  $('git-push').textContent = ahead ? `푸시 ${ahead}` : '푸시'

  $('git-count').textContent = files.length
  $('git-all').checked = files.length > 0 && files.every((f) => f.staged && !f.unstaged)
  $('git-all').indeterminate = !$('git-all').checked && files.some((f) => f.staged)
  const focused = document.activeElement?.dataset.path
  $('git-files').replaceChildren(...files.map(renderFile))
  if (focused) [...$('git-files').querySelectorAll('input')].find((i) => i.dataset.path === focused)?.focus()

  const lanes = Math.max(1, ...commits.map((c) => Math.max(c.column, ...c.top, ...c.pass, ...c.bottom) + 1))
  $('git-commits').replaceChildren(...commits.map((c) => renderCommit(c, lanes)))
  $('git-more').hidden = !gitData.more
  renderBranches()
  updateGitButtons()
}

const stagePaths = (files) => files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path]))

// 체크 = 다음 커밋에 넣음(스테이징). 일부만 넣은 파일은 가로줄로 보인다.
function renderFile(file) {
  const box = el('input')
  box.type = 'checkbox'
  box.checked = file.staged && !file.unstaged
  box.indeterminate = file.staged && file.unstaged
  box.dataset.path = file.path
  box.onchange = () => (box.checked ? gitDo('stage', [file.path]) : gitDo('unstage', stagePaths([file])))
  const slash = file.path.replace(/\/$/, '').lastIndexOf('/') + 1
  const label = el('label')
  label.title = file.from ? `${file.from} → ${file.path}` : file.path
  label.append(box, el('span', 'file-name', file.path.slice(slash)), el('span', 'file-dir', file.path.slice(0, slash)), el('span', `state state-${file.state}`, file.state))
  const item = el('li')
  item.append(label)
  return item
}

function renderCommit(commit, lanes) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const x = (lane) => lane * LANE + LANE / 2
  const middle = ROW / 2
  const shape = (name, attributes) => {
    const node = document.createElementNS(svg.namespaceURI, name)
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
    svg.append(node)
  }
  const line = (from, y1, to, y2, lane) => shape('path', {
    d: `M${x(from)} ${y1}C${x(from)} ${(y1 + y2) / 2} ${x(to)} ${(y1 + y2) / 2} ${x(to)} ${y2}`,
    stroke: LANE_COLORS[lane % LANE_COLORS.length],
  })
  svg.setAttribute('width', lanes * LANE)
  svg.setAttribute('height', ROW)
  svg.setAttribute('aria-hidden', 'true')
  for (const lane of commit.pass) line(lane, 0, lane, ROW, lane)
  for (const lane of commit.top) line(lane, 0, commit.column, middle, lane)
  for (const lane of commit.bottom) line(commit.column, middle, lane, ROW, lane)
  shape('circle', { cx: x(commit.column), cy: middle, r: 4, fill: LANE_COLORS[commit.column % LANE_COLORS.length] })

  const info = el('div', 'commit-info')
  info.append(...commit.refs.map((ref) => el('span', ref.startsWith('HEAD') ? 'ref head' : 'ref', ref.replace('HEAD -> ', '').replace('tag: ', ''))),
    el('span', 'commit-meta', `${commit.author} · ${commitTime(commit.time)}`))
  const text = el('div', 'commit-text')
  text.append(el('div', 'commit-subject', commit.subject), info)
  const item = el('li')
  item.title = `${commit.hash.slice(0, 7)}  ${commit.subject}`
  item.append(svg, text)
  return item
}

const yearFormat = new Intl.DateTimeFormat('ko', { year: 'numeric', month: 'long', day: 'numeric' })
const commitTime = (time) => (new Date(time).getFullYear() === new Date().getFullYear() ? timeFormat : yearFormat).format(time)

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

$('git-fetch').onclick = () => gitDo('fetch')
$('git-pull').onclick = () => gitDo('pull')
$('git-push').onclick = () => gitDo('push')
$('git-all').onchange = () => ($('git-all').checked ? gitDo('stage', gitData.files.map((f) => f.path)) : gitDo('unstage', stagePaths(gitData.files.filter((f) => f.staged))))
$('git-message').oninput = updateGitButtons
$('git-message').onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) $('git-commit').click() }
$('git-commit').onclick = async () => {
  const message = $('git-message').value
  if (!await gitDo('commit', message)) return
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
