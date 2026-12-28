// 이 컴퓨터의 Claude Code가 로그인한 계정과 사용 한도(Claude Code의 /usage와 같은 값).
// 계정은 ~/.claude.json, 토큰은 ~/.claude/.credentials.json(맥은 키체인)에서 읽는다. 토큰은 이 컴퓨터 밖으로 내보내지 않는다.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const home = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }

function token() {
  const fromFile = readJson(path.join(home(), '.credentials.json'))?.claudeAiOauth
  if (fromFile?.accessToken) return fromFile
  if (process.platform !== 'darwin') return null
  try {
    const raw = execFileSync('security', ['find-generic-password', '-s', 'Claude Code-credentials', '-w'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
    return JSON.parse(raw).claudeAiOauth ?? null
  } catch {
    return null
  }
}

const PLANS = { max: 'Max', pro: 'Pro', team: 'Team', enterprise: 'Enterprise', free: 'Free' }
const limit = (v) => (v && typeof v.utilization === 'number' ? { used: Math.round(v.utilization), resetsAt: v.resets_at ?? null } : null)

let cache = null // { at, value }
async function claudeAccount() {
  if (cache && Date.now() - cache.at < 60_000) return cache.value
  const config = readJson(path.join(os.homedir(), '.claude.json')) ?? readJson(path.join(home(), '.claude.json'))
  const a = config?.oauthAccount
  const oauth = token()
  const tier = String(oauth?.rateLimitTier ?? a?.userRateLimitTier ?? '').match(/_(\d+x)$/)?.[1]
  const account = a ? {
    email: a.emailAddress ?? null,
    name: a.displayName || a.fullName || null,
    organization: /'s Organization$/.test(a.organizationName ?? '') ? null : a.organizationName ?? null, // 개인 계정의 기본 조직 이름은 보이지 않는다
    plan: [PLANS[oauth?.subscriptionType] ?? oauth?.subscriptionType ?? null, tier].filter(Boolean).join(' ') || null,
  } : null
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

module.exports = { claudeAccount }
