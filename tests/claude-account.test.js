const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

// 가짜 홈에 Claude Code 파일을 두고 계정을 저장·교체한다. 실제 계정은 건드리지 않는다.
test('계정을 저장해 두고 바꾸면 로그인 파일과 계정 정보가 그 계정 것으로 바뀐다', { skip: process.platform === 'darwin' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-claude-'))
  const oldHome = process.env.HOME
  const oldDir = process.env.CLAUDE_CONFIG_DIR
  process.env.HOME = root
  delete process.env.CLAUDE_CONFIG_DIR
  try {
    const { claudeAccounts } = require('../src/claude-account')
    const creds = path.join(root, '.claude', '.credentials.json')
    const config = path.join(root, '.claude.json')
    const login = (uuid, email, token) => {
      fs.mkdirSync(path.dirname(creds), { recursive: true })
      fs.writeFileSync(creds, JSON.stringify({ claudeAiOauth: { accessToken: token, refreshToken: `r-${token}`, subscriptionType: 'max' } }))
      fs.writeFileSync(config, JSON.stringify({ numStartups: 3, oauthAccount: { accountUuid: uuid, emailAddress: email } }))
    }
    const accounts = claudeAccounts(path.join(root, 'data'))

    login('a', 'a@example.com', 'tokA')
    assert.deepStrictEqual(accounts.list(), { accounts: [], currentSaved: false, loggedIn: true })
    accounts.save()
    login('b', 'b@example.com', 'tokB') // 다른 계정으로 /login 한 것
    accounts.save()
    assert.deepStrictEqual(accounts.list().accounts.map((a) => [a.email, a.current]).sort(), [['a@example.com', false], ['b@example.com', true]])

    // b가 쓰는 동안 토큰이 새로 발급됐다. 바꾸기 전에 그 최신 토큰을 b 사본에 남겨야 한다.
    fs.writeFileSync(creds, JSON.stringify({ claudeAiOauth: { accessToken: 'tokB2', refreshToken: 'r-tokB2' } }))
    accounts.use('a')
    assert.strictEqual(JSON.parse(fs.readFileSync(creds, 'utf8')).claudeAiOauth.accessToken, 'tokA')
    const cfg = JSON.parse(fs.readFileSync(config, 'utf8'))
    assert.strictEqual(cfg.oauthAccount.emailAddress, 'a@example.com')
    assert.strictEqual(cfg.numStartups, 3) // 다른 설정은 그대로
    assert.strictEqual((fs.statSync(creds).mode & 0o777), 0o600)

    accounts.use('b')
    assert.strictEqual(JSON.parse(fs.readFileSync(creds, 'utf8')).claudeAiOauth.accessToken, 'tokB2')
    assert.ok(!JSON.stringify(accounts.list()).includes('tok')) // 목록에는 토큰이 없다

    accounts.remove('a')
    assert.deepStrictEqual(accounts.list().accounts.map((a) => a.email), ['b@example.com'])
    assert.throws(() => accounts.use('a'), /저장한 계정이 없습니다/)
  } finally {
    process.env.HOME = oldHome
    if (oldDir !== undefined) process.env.CLAUDE_CONFIG_DIR = oldDir
    fs.rmSync(root, { recursive: true, force: true })
  }
})
