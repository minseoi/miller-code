#!/usr/bin/env node
// 헤드리스 서버: 창 없이 Miller Code를 돌리고, 공유한 작업 공간을 Tailscale 너머의 기기에 연다.
//
//   node src/server.js              서버를 켠다(npm run server)
//   node src/server.js share <폴더>   작업 공간을 공유한다
//   node src/server.js unshare <폴더> 공유를 끈다
//   node src/server.js list         공유한 작업 공간
//   node src/server.js service      systemd 사용자 서비스로 등록한다(Linux)
//   node src/server.js relay <주소>   릴레이를 쓴다(Tailscale 없는 기기용). relay off로 끈다
//   node src/server.js pair         기기를 연결할 연결 코드를 만든다
//   node src/server.js devices      연결한 기기 (revoke <이름|ID>로 연결을 끊는다)
//   node src/server.js runner ...   세션을 대신 돌릴 다른 컴퓨터(실행 위치)
//
// 서버를 꺼도 터미널은 터미널 호스트에서 계속 돈다. 다시 켜면 그대로 붙고,
// 컴퓨터를 다시 켜 터미널이 사라졌으면 돌던 Claude 대화를 이어서 다시 연다.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createCore, defaultDataDir, lock } = require('./core')
const { createHosting } = require('./hosting')
const { relayFiles } = require('./relay-host')
const { serveCommand } = require('./remote')

const dataDir = process.env.MILLER_CODE_DATA || defaultDataDir()
const log = (...args) => console.log(new Date().toLocaleString('sv-SE'), ...args)

function usage() {
  console.log(`사용법: miller-server [명령]

  start            서버를 켠다(기본)
  share <폴더>     작업 공간을 원격에 공유한다
  unshare <폴더>   공유를 끈다
  list             공유한 작업 공간을 보인다
  service          systemd 사용자 서비스로 등록하고 켠다(Linux)
  https-port <n>   tailnet에 열 https 포트(기본 443). 443을 다른 서비스가 쓰면 8443 등으로

  relay <주소>     릴레이를 쓴다. 비밀값은 MILLER_RELAY_SECRET이나 입력으로 받는다
  relay off        릴레이를 끈다
  relay            릴레이 설정을 보인다
  pair             기기를 연결할 연결 코드를 만든다(10분 동안 한 번)
  devices          연결한 기기를 보인다
  revoke <기기>    기기의 연결을 끊는다(이름이나 ID)

  runner                              실행 위치(세션을 대신 돌릴 다른 컴퓨터)와 연결한 작업 공간
  runner add <주소|연결 코드> <이름>  컴퓨터를 더한다. 주소는 Tailscale 기기 이름, 연결 코드는 그 컴퓨터가 만든 것
  runner link <작업 공간> <이름> <그 컴퓨터의 폴더>   이 작업 공간의 세션을 그 컴퓨터의 폴더에서 돌릴 수 있게 한다
  runner unlink <작업 공간> <이름>   연결을 끊는다
  runner remove <이름>               컴퓨터를 뺀다

데이터 폴더: ${dataDir} (MILLER_CODE_DATA로 바꾼다)`)
}

// 설정만 바꾸는 명령은 서버가 돌고 있어도 된다. 돌고 있는 서버는 host.json을 매번 다시 읽는다.
async function share(dir, on) {
  if (!dir) return usage()
  const core = createCore({ dataDir })
  const resolved = await core.share(path.resolve(dir), on)
  console.log(`${on ? '공유함' : '공유 끔'}: ${resolved}`)
}

function list() {
  const { shared } = createCore({ dataDir }).hostSettings()
  if (!shared.length) return console.log('공유한 작업 공간이 없습니다. miller-server share <폴더>로 공유하세요.')
  for (const dir of shared) console.log(`${fs.existsSync(dir) ? '  ' : '! '}${dir}`)
}

const ask = (question) => new Promise((resolve) => {
  const rl = require('node:readline').createInterface({ input: process.stdin, output: process.stdout })
  rl.question(question, (answer) => { rl.close(); resolve(answer.trim()) })
})

async function relay(url) {
  const core = createCore({ dataDir })
  if (!url) {
    const config = core.hostSettings().relay
    return console.log(config ? `릴레이: ${config.url}` : '릴레이를 쓰지 않습니다. miller-server relay <주소>로 켭니다.')
  }
  if (url === 'off') {
    core.changeHost({ relay: null })
    return console.log('릴레이를 껐습니다.')
  }
  if (!/^https?:\/\//.test(url)) throw new Error('릴레이 주소는 https://로 시작해야 합니다')
  const secret = process.env.MILLER_RELAY_SECRET || await ask('릴레이 비밀값(MILLER_RELAY_SECRET): ')
  if (!secret) throw new Error('비밀값이 필요합니다')
  core.changeHost({ relay: { url: url.replace(/\/+$/, ''), secret } })
  console.log(`릴레이를 씁니다: ${url}\n돌고 있는 서버는 바로 붙습니다. 기기를 연결하려면: miller-server pair`)
}

function pairCode() {
  const config = createCore({ dataDir }).hostSettings().relay
  if (!config) throw new Error('릴레이를 먼저 정하세요: miller-server relay <주소>')
  const { code, expires } = relayFiles(dataDir).createCode(config.url)
  console.log(`연결 코드 (${new Date(expires).toLocaleTimeString('sv-SE')}까지, 한 번만 쓸 수 있습니다):

${code}

휴대폰은 웹앱의 설정 › 컴퓨터에, 다른 컴퓨터의 Miller Code에서는 작업 공간 + › 다른 컴퓨터 연결…에 붙여 넣습니다.`)
}

function devices() {
  const list = relayFiles(dataDir).devices()
  if (!list.length) return console.log('연결한 기기가 없습니다. miller-server pair로 연결 코드를 만드세요.')
  const time = (t) => (t ? new Date(t).toLocaleString('sv-SE') : '-')
  for (const d of list) console.log(`${d.name}\n  ID ${d.id}  연결 ${time(d.pairedAt)}  마지막 접속 ${time(d.lastSeen)}`)
}

function revoke(target) {
  if (!target) return usage()
  const device = relayFiles(dataDir).revoke(target)
  console.log(`연결을 끊었습니다: ${device.name}`)
}

// systemd 유닛 파일의 값은 큰따옴표로 감싼다. 데이터 폴더(~/.config/Miller Code)에 띄어쓰기가 있다.
const quote = (value) => `"${String(value).replace(/[\\"]/g, '\\$&').replace(/%/g, '%%')}"`

function service() {
  if (process.platform !== 'linux') throw new Error('systemd 서비스는 Linux에서만 등록합니다')
  const unitDir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd/user')
  const unit = path.join(unitDir, 'miller-server.service')
  fs.mkdirSync(unitDir, { recursive: true })
  // 로그인 셸의 PATH를 넣어야 터미널 안에서 claude와 git을 찾는다.
  fs.writeFileSync(unit, `[Unit]
Description=Miller Code 헤드리스 서버
After=network-online.target tailscaled.service

[Service]
ExecStart=${quote(process.execPath)} ${quote(__filename)} start
Environment=${quote(`PATH=${process.env.PATH}`)}
Environment=${quote(`MILLER_CODE_DATA=${dataDir}`)}
Restart=on-failure
RestartSec=5
# 서버를 다시 켜도 터미널(과 그 안의 Claude)은 그대로 둔다
KillMode=process

[Install]
WantedBy=default.target
`)
  console.log(`등록함: ${unit}`)
  execFileSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'inherit' })
  execFileSync('systemctl', ['--user', 'enable', '--now', 'miller-server'], { stdio: 'inherit' })
  console.log(`켰습니다. 상태: systemctl --user status miller-server
로그아웃해도 계속 돌게 하려면 한 번: sudo loginctl enable-linger ${os.userInfo().username}`)
}

async function start() {
  const holder = lock(dataDir)
  if (holder) throw new Error(`이 데이터 폴더를 다른 Miller Code(프로세스 ${holder})가 쓰고 있습니다. 데스크톱 앱을 끄고 다시 켜세요.`)
  const core = createCore({ dataDir, nodePath: process.execPath })
  const hosting = createHosting(core, { log, onPaired: (device) => log(`새 기기가 연결되었습니다: ${device.name}`) })
  await core.ensureHost()
  core.watchBoards()
  log(`데이터 폴더: ${dataDir}`)
  await restore(core)
  setInterval(() => save(core), 10000)

  // Tailscale이 아직 준비되지 않았으면 기다렸다가 다시 시도한다.
  let warned = ''
  const serve = async () => {
    try {
      const status = await hosting.start()
      if (status.served) log(`원격 접속: ${status.url}`)
      else log(`원격 서버가 127.0.0.1:${status.port}에서 기다립니다. ${status.error ?? `tailnet에 열려면: ${status.command}`}`)
      const { shared } = core.hostSettings()
      if (!shared.length) log('공유한 작업 공간이 없습니다. miller-server share <폴더>로 공유하세요.')
      else log(`공유한 작업 공간: ${shared.join(', ')}`)
    } catch (err) {
      if (err.message !== warned) log(`원격 서버를 켜지 못했습니다: ${err.message} (30초마다 다시 시도합니다)`)
      warned = err.message
      setTimeout(serve, 30000)
    }
  }
  await serve()

  // 릴레이: 설정(host.json)이 바뀌면(miller-server relay) 다시 붙는다.
  hosting.configureRelay()
  let relayConfig = JSON.stringify(core.hostSettings().relay)
  let sharedConfig = JSON.stringify(core.hostSettings().shared)
  fs.watch(dataDir, (_event, file) => {
    if (file === 'runners.json') return hosting.runners.reload()
    if (file !== 'host.json') return
    // miller-server share/unshare: 연결한 기기들이 작업 공간 목록을 다시 받게 알린다.
    const shared = JSON.stringify(core.hostSettings().shared)
    if (shared !== sharedConfig) { sharedConfig = shared; hosting.changed() }
    const next = JSON.stringify(core.hostSettings().relay)
    if (next === relayConfig) return
    relayConfig = next
    hosting.configureRelay()
    if (!core.hostSettings().relay) log('릴레이를 껐습니다')
  })

  // 꺼도 터미널은 남긴다(다시 켜면 붙는다). 끄기 전에 돌던 대화를 적어 둔다.
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      save(core)
      hosting.close()
      log('서버를 끕니다. 터미널은 계속 돕니다.')
      process.exit(0)
    })
  }
}

// 작업 공간마다 돌고 있는 터미널을 적어 둔다(데스크톱 앱의 탭 저장과 같은 모양).
function save(core) {
  const states = {}
  for (const [id, { meta }] of core.terminals) {
    if (!meta?.space) continue
    states[meta.space] ??= { active: 0, tabs: [] }
    states[meta.space].tabs.push({ id, area: 'main', kind: meta.kind ?? '터미널', name: meta.kind ?? '터미널', command: meta.command })
  }
  try {
    core.handlers['tabs:save'](states)
  } catch (err) {
    log('터미널 목록을 저장하지 못했습니다', err.message)
  }
}

// 컴퓨터를 다시 켜 터미널이 사라졌으면, 공유한 작업 공간에서 돌던 Claude 대화를 이어서 다시 연다.
// 셸만 있던 터미널은 다시 열지 않는다.
async function restore(core) {
  for (const dir of core.hostSettings().shared) {
    if (!fs.existsSync(dir)) continue
    const { tabs } = await core.handlers['tabs:load'](dir)
    for (const tab of tabs) {
      if (tab.attach !== undefined || !tab.resume) continue
      try {
        await core.handlers['terminal:create'](dir, { command: tab.command, resume: tab.resume, cwd: tab.cwd, kind: tab.kind })
        log(`대화를 다시 열었습니다: ${path.basename(dir)} ${tab.resume}`)
      } catch (err) {
        log(`대화를 다시 열지 못했습니다: ${tab.resume} ${err.message}`)
      }
    }
  }
}

function httpsPort(value) {
  const core = createCore({ dataDir })
  if (value === undefined) return console.log(`https 포트: ${core.hostSettings().httpsPort}`)
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('포트는 1~65535 사이의 숫자입니다')
  core.changeHost({ httpsPort: port })
  console.log(`https 포트: ${port}\ntailnet에 열려면: ${serveCommand(port)}`)
}

// 실행 위치: 이 컴퓨터의 작업 공간 세션을 다른 컴퓨터(예: 고성능 데스크톱)에서 돌린다. 돌고 있는 서버는 runners.json을 지켜본다.
async function runner(action, ...args) {
  const { runnerStore } = require('./runners')
  const store = runnerStore(dataDir)
  const hostOf = (name) => {
    const { runners } = store.config()
    const host = Object.keys(runners).find((h) => h === name || runners[h].name === name)
    if (!host) throw new Error(`없는 실행 위치입니다: ${name} (runner로 목록을 봅니다)`)
    return host
  }
  if (!action) {
    const { runners, links } = store.config()
    if (!Object.keys(runners).length) return console.log('실행 위치가 없습니다. miller-server runner add <주소|연결 코드> <이름>으로 더합니다.')
    for (const [host, { name }] of Object.entries(runners)) {
      console.log(`${name}  (${host.startsWith('relay:') ? '릴레이' : host})`)
      for (const [space, map] of Object.entries(links)) if (map[host]) console.log(`  ${space} → ${map[host]}`)
    }
    return
  }
  if (action === 'add') {
    const [target, name] = args
    if (!target || !name) return usage()
    let host = target
    if (target.includes(require('../shared/e2ee').CODE_PREFIX)) {
      const { createHosts } = require('./hosts')
      const hosts = createHosts(() => {}, { dataDir })
      try { host = (await hosts.pair(target, `${os.hostname()} (Miller Code 서버)`)).host } finally { hosts.close() }
    }
    store.changeConfig((c) => { c.runners[host] = { name } })
    return console.log(`더함: ${name}\n작업 공간을 연결하려면: miller-server runner link <작업 공간> ${name} <그 컴퓨터의 폴더>`)
  }
  if (action === 'link') {
    const [space, name, remoteDir] = args
    if (!space || !name || !remoteDir) return usage()
    const host = hostOf(name)
    const dir = fs.realpathSync(path.resolve(space))
    if (!createCore({ dataDir }).isShared(dir)) throw new Error(`공유한 작업 공간이 아닙니다: ${dir} (miller-server share로 먼저 공유하세요)`)
    store.changeConfig((c) => { c.links[dir] = { ...c.links[dir], [host]: remoteDir } })
    return console.log(`연결함: ${dir} → ${name}:${remoteDir}\n그 컴퓨터의 Miller Code에서도 이 폴더를 공유해 두어야 합니다.`)
  }
  if (action === 'unlink') {
    const [space, name] = args
    if (!space || !name) return usage()
    const host = hostOf(name)
    const dir = fs.realpathSync(path.resolve(space))
    store.changeConfig((c) => { if (c.links[dir]) delete c.links[dir][host] })
    return console.log(`연결을 끊었습니다: ${dir} → ${name}`)
  }
  if (action === 'remove') {
    const host = hostOf(args[0])
    store.changeConfig((c) => {
      delete c.runners[host]
      for (const map of Object.values(c.links)) delete map[host]
    })
    return console.log(`뺐습니다: ${args[0]}`)
  }
  usage()
}

const [command = 'start', arg, ...rest] = process.argv.slice(2)
const commands = { start, share: () => share(arg, true), unshare: () => share(arg, false), list, service, relay: () => relay(arg), pair: pairCode, devices, revoke: () => revoke(arg), 'https-port': () => httpsPort(arg), runner: () => runner(arg, ...rest), help: usage, '--help': usage, '-h': usage }
if (!Object.hasOwn(commands, command)) {
  usage()
  process.exit(1)
}
Promise.resolve(commands[command]()).catch((err) => {
  console.error(err.message)
  process.exit(1)
})
