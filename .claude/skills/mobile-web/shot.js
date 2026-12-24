// 모바일 웹앱(개발 서버)을 휴대폰 크기 헤드리스 브라우저로 열고, 단계를 따라 누른 뒤 찍는다.
// 쓰는 법: node shot.js <출력.png> [click:글자] [fill:placeholder=값] [wait:ms] [scroll:px] [shot:파일.png] [full]
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function findPlaywright() {
  const home = os.homedir()
  const candidates = [process.env.PLAYWRIGHT_CORE, 'playwright-core', path.join(__dirname, '../../../node_modules/playwright-core'), path.join(__dirname, '../../../mobile/node_modules/playwright-core')]
  for (const base of [path.join(home, '.npm/_npx'), path.join(home, 'Apps')]) {
    try { for (const d of fs.readdirSync(base)) candidates.push(path.join(base, d, 'node_modules/playwright-core')) } catch {}
  }
  for (const c of candidates.filter(Boolean)) {
    try { return require(c) } catch {}
  }
  throw new Error('playwright-core를 찾지 못했습니다. SKILL.md의 "브라우저" 항목대로 받고 PLAYWRIGHT_CORE로 경로를 주세요.')
}

// playwright가 자기 브라우저를 못 찾으면 캐시에 있는 가장 새 headless shell을 쓴다.
function cachedShell() {
  const cache = path.join(os.homedir(), '.cache/ms-playwright')
  const dirs = fs.existsSync(cache) ? fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse() : []
  for (const d of dirs) {
    for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, 'chrome-headless-shell')
      if (fs.existsSync(exe)) return exe
    }
  }
  return undefined
}

async function main() {
  const [out, ...steps] = process.argv.slice(2)
  if (!out) throw new Error('출력 파일을 주세요: node shot.js <출력.png> [단계...]')
  const { chromium } = findPlaywright()
  const browser = await chromium.launch().catch(() => chromium.launch({ executablePath: cachedShell() }))
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(String(e)))
  let fullPage = false
  const settle = () => page.waitForTimeout(1200)
  try {
    await page.goto(process.env.MOBILE_WEB_URL || 'http://localhost:8099', { waitUntil: 'networkidle', timeout: 120000 })
    await settle()
    for (const step of steps) {
      const [kind, ...rest] = step.split(':')
      const arg = rest.join(':')
      if (kind === 'click') await page.getByText(arg, { exact: false }).last().click()
      else if (kind === 'fill') { const [ph, ...value] = arg.split('='); await page.getByPlaceholder(ph).fill(value.join('=')) }
      else if (kind === 'wait') await page.waitForTimeout(Number(arg))
      else if (kind === 'scroll') await page.mouse.wheel(0, Number(arg))
      else if (kind === 'shot') await page.screenshot({ path: arg })
      else if (kind === 'full') fullPage = true
      else throw new Error(`모르는 단계: ${step}`)
      await settle()
    }
    // 화면 안의 스크롤 영역까지 다 보이게 가장 긴 높이로 창을 늘린다.
    if (fullPage) {
      const height = await page.evaluate(() => Math.max(844, ...[...document.querySelectorAll('*')].map((e) => e.scrollHeight)))
      await page.setViewportSize({ width: 390, height })
      await settle()
    }
    await page.screenshot({ path: out })
    console.log(`saved: ${out}`)
  } finally {
    console.log('errors:', JSON.stringify(errors.slice(0, 10)))
    await browser.close()
  }
}

main().catch((err) => { console.error(err.message); process.exit(1) })
