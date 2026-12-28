// 이 컴퓨터의 Claude Code가 로그인한 계정과 사용 한도(Claude Code의 /usage와 같은 값).
// 계정은 ~/.claude.json, 토큰은 ~/.claude/.credentials.json(맥은 키체인)에서 읽는다. 토큰은 이 컴퓨터 밖으로 내보내지 않는다.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawn } = require('node:child_process')

const home = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
const credentialsFile = () => path.join(home(), '.credentials.json')
// 계정 정보(oauthAccount)가 든 설정 파일. Claude Code와 같은 순서로 찾는다.
const configFile = () => [path.join(os.homedir(), '.claude.json'), path.join(home(), '.claude.json')].find((f) => fs.existsSync(f)) ?? path.join(os.homedir(), '.claude.json')
const KEYCHAIN = 'Claude Code-credentials'

// 로그인 정보 전체({ claudeAiOauth, ... }). 파일이 없으면 맥은 키체인에서 읽는다. where: 어디서 읽었는지
function credentials() {
  const fromFile = readJson(credentialsFile())
  if (fromFile?.claudeAiOauth?.accessToken) return { value: fromFile, where: 'file' }
  if (process.platform !== 'darwin') return null
  try {
    const raw = execFileSync('security', ['find-generic-password', '-s', KEYCHAIN, '-w'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
    return { value: JSON.parse(raw), where: 'keychain' }
  } catch {
    return null
  }
}
const token = () => credentials()?.value?.claudeAiOauth ?? null

// 다른 프로세스가 반쯤 쓴 파일을 읽지 않게 임시 파일에 쓰고 바꿔 끼운다.
function writeSecret(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.miller-${process.pid}`
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.renameSync(tmp, file)
}

function accountOf(a) {
  if (!a) return null
  return {
    email: a.emailAddress ?? null,
    name: a.displayName || a.fullName || null,
    organization: /'s Organization$/.test(a.organizationName ?? '') ? null : a.organizationName ?? null, // 개인 계정의 기본 조직 이름은 보이지 않는다
  }
}
const planOf = (oauth, a) => {
  const tier = String(oauth?.rateLimitTier ?? a?.userRateLimitTier ?? '').match(/_(\d+x)$/)?.[1]
  return [PLANS[oauth?.subscriptionType] ?? oauth?.subscriptionType ?? null, tier].filter(Boolean).join(' ') || null
}

const PLANS = { max: 'Max', pro: 'Pro', team: 'Team', enterprise: 'Enterprise', free: 'Free' }
const limit = (v) => (v && typeof v.utilization === 'number' ? { used: Math.round(v.utilization), resetsAt: v.resets_at ?? null } : null)

let cache = null // { at, value }
async function claudeAccount() {
  if (cache && Date.now() - cache.at < 60_000) return cache.value
  const config = readJson(path.join(os.homedir(), '.claude.json')) ?? readJson(path.join(home(), '.claude.json'))
  const a = config?.oauthAccount
  const oauth = token()
  const account = a ? { ...accountOf(a), plan: planOf(oauth, a) } : null
  let usage = null
  let error = ''
  if (!oauth?.accessToken) error = account ? 'Claude 구독 로그인 토큰을 찾지 못해 사용 한도를 알 수 없습니다' : 'Claude Code에 로그인되어 있지 않습니다'
  else {
    try {
      const res = await fetch('https://api.anthropic.com/api/oauth/usage', { headers: { Authorization: `Bearer ${oauth.accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' }, signal: AbortSignal.timeout(8000) })
      if (res.status === 401) error = '로그인 토큰이 만료됐습니다. 이 컴퓨터에서 Claude를 한 번 실행하면 갱신됩니다'
      else if (!res.ok) error = `사용 한도를 읽지 못했습니다 (${res.status})`
      else {
        const u = await res.json()
        usage = { session: limit(u.five_hour), week: limit(u.seven_day), weekOpus: limit(u.seven_day_opus), weekSonnet: limit(u.seven_day_sonnet) }
      }
    } catch (err) {
      error = `사용 한도를 읽지 못했습니다: ${err.message}`
    }
  }
  const value = { account, usage, error }
  cache = { at: Date.now(), value }
  return value
}

// ── 계정 바꾸기 ──
// 계정마다 로그인 정보(.credentials.json 내용)와 계정 정보(oauthAccount)를 Miller Code 데이터 폴더에 저장해 두고,
// 바꿀 때 Claude Code의 파일을 그 계정 것으로 갈아 끼운다. 실행 중인 Claude 세션은 로그인 파일이 바뀐 것을 알아채고 따라간다.
// 토큰은 쓰는 동안 계속 새로 발급되므로, 바꾸기 직전에 지금 계정의 최신 로그인 정보를 그 계정 사본에 먼저 저장한다.
// 사본은 이 컴퓨터 밖으로 내보내지 않는다(목록에는 이메일·요금제만 담는다).
const logins = new Map() // 진행 중인 계정 추가(로그인) 들. 요청마다 claudeAccounts를 새로 만들어도 이어지게 밖에 둔다
const LOGIN_TIMEOUT = 10 * 60_000

function claudeAccounts(dataDir) {
  const dir = path.join(dataDir, 'claude-accounts')
  const fileOf = (id) => path.join(dir, `${encodeURIComponent(id)}.json`)
  const idOf = (a) => a?.accountUuid || a?.emailAddress || null
  const current = () => {
    const a = readJson(configFile())?.oauthAccount ?? null
    return { account: a, id: idOf(a), credentials: credentials() }
  }
  const saved = () => {
    let names = []
    try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')) } catch {}
    return names.map((n) => readJson(path.join(dir, n))).filter((p) => p?.id && p.credentials)
  }
  // 지금 로그인을 그 계정 사본에 저장한다(있으면 최신으로 덮는다).
  const store = () => {
    const now = current()
    if (!now.id || !now.credentials) throw new Error('Claude Code에 로그인되어 있지 않습니다')
    writeSecret(fileOf(now.id), JSON.stringify({ id: now.id, account: now.account, credentials: now.credentials.value, savedAt: Date.now() }))
    return now.id
  }
  // 지금 로그인한 계정은 따로 넣지 않아도 목록에 있다(볼 때마다 최신 로그인 정보로 저장한다).
  const list = () => {
    const now = current()
    if (now.id && now.credentials) { try { store() } catch {} }
    const profiles = saved().map((p) => ({ id: p.id, ...accountOf(p.account), plan: planOf(p.credentials.claudeAiOauth, p.account), current: p.id === now.id }))
    return { accounts: profiles, currentSaved: profiles.some((p) => p.current), loggedIn: !!(now.id && now.credentials) }
  }
  // ── 계정 추가: 지금 계정을 건드리지 않게 임시 설정 폴더에서 `claude auth login`을 돌린다 ──
  // 로그인 주소를 돌려주고, 사용자가 그 주소에서 로그인해 받은 코드를 넘기면 끝난 로그인을 저장한 계정으로 들여온다.
  const loginsDir = path.join(dataDir, 'claude-logins')
  const finish = (login) => {
    const creds = readJson(path.join(login.dir, '.credentials.json'))
    const account = readJson(path.join(login.dir, '.claude.json'))?.oauthAccount
    const id = idOf(account)
    if (!creds?.claudeAiOauth?.accessToken || !id) throw new Error(process.platform === 'darwin' ? '맥에서는 아직 여기서 계정을 등록할 수 없습니다. Claude에서 /login 하면 그 계정이 목록에 저절로 들어갑니다.' : '로그인 정보를 찾지 못했습니다')
    writeSecret(fileOf(id), JSON.stringify({ id, account, credentials: creds, savedAt: Date.now() }))
  }
  const drop = (id) => {
    const login = logins.get(id)
    if (!login) return
    logins.delete(id)
    clearTimeout(login.timer)
    login.child.kill()
    fs.rmSync(login.dir, { recursive: true, force: true })
  }
  const startLogin = (command = 'claude') => new Promise((resolve, reject) => {
    const id = Math.random().toString(36).slice(2, 10)
    const dir = path.join(loginsDir, id)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    // BROWSER=true: 이 컴퓨터에서 브라우저를 열지 않는다(휴대폰에서도 같은 주소를 연다). 주소를 열어 로그인하면 코드가 나온다.
    const child = spawn(command, ['auth', 'login', '--claudeai'], { env: { ...process.env, CLAUDE_CONFIG_DIR: dir, BROWSER: 'true' }, stdio: ['pipe', 'pipe', 'pipe'] })
    const login = { id, dir, child, out: '', exited: null, waiters: [], timer: setTimeout(() => drop(id), LOGIN_TIMEOUT) }
    logins.set(id, login)
    const read = (chunk) => {
      login.out += chunk
      const url = login.out.match(/https:\/\/\S+\/oauth\/authorize\S*/)?.[0]
      if (url && !login.url) { login.url = url; resolve({ login: id, url }) }
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('error', (err) => { drop(id); reject(new Error(`claude를 실행하지 못했습니다: ${err.message}`)) })
    child.on('exit', (code) => {
      login.exited = code
      if (!logins.has(id)) fs.rmSync(dir, { recursive: true, force: true }) // 취소한 뒤 끝나며 남긴 파일까지 지운다
      for (const w of login.waiters) w(code)
      if (!login.url) { drop(id); reject(new Error(login.out.trim().split('\n').pop() || '로그인 주소를 받지 못했습니다')) }
    })
  })
  const finishLogin = async (id, code) => {
    const login = logins.get(id)
    if (!login) throw new Error('로그인이 끝났거나 시간이 지났습니다. 계정 추가를 다시 눌러 주세요.')
    const clean = String(code ?? '').trim()
    if (!clean) throw new Error('코드를 넣어 주세요')
    const exited = login.exited !== null ? Promise.resolve(login.exited) : new Promise((r) => login.waiters.push(r))
    login.child.stdin.write(clean + '\n')
    const result = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 30_000))])
    try {
      if (result === 'timeout') throw new Error('로그인이 끝나지 않았습니다. 코드를 다시 확인해 주세요.')
      if (result !== 0) throw new Error(login.out.trim().split('\n').filter(Boolean).pop() || '로그인하지 못했습니다')
      finish(login)
    } finally {
      drop(id)
    }
    return list()
  }

  return {
    list,
    startLogin,
    finishLogin,
    cancelLogin(id) { drop(id); return list() },
    save() { store(); return list() },
    use(id) {
      const target = saved().find((p) => p.id === id)
      if (!target) throw new Error('목록에 없는 계정입니다')
      const now = current()
      if (now.id === id) return list()
      if (now.id && now.credentials) store() // 지금 계정의 최신 토큰을 먼저 남긴다
      const text = JSON.stringify(target.credentials)
      if (now.credentials?.where === 'keychain') {
        execFileSync('security', ['add-generic-password', '-U', '-s', KEYCHAIN, '-a', os.userInfo().username, '-w', text], { timeout: 5000, stdio: 'ignore' })
      } else {
        writeSecret(credentialsFile(), text)
      }
      const file = configFile()
      const config = readJson(file) ?? {}
      writeSecret(file, JSON.stringify({ ...config, oauthAccount: target.account }, null, 2))
      cache = null
      return list()
    },
    remove(id) {
      fs.rmSync(fileOf(id), { force: true })
      return list()
    },
  }
}

module.exports = { claudeAccount, claudeAccounts }
