#!/usr/bin/env node
// 헤드리스 서버: 창 없이 Miller Code를 돌리고, 공유한 작업 공간을 Tailscale 너머의 기기에 연다.
//
//   node src/server.js              서버를 켠다(npm run server)
//   node src/server.js share <폴더>   작업 공간을 공유한다
//   node src/server.js unshare <폴더> 공유를 끈다
//   node src/server.js list         공유한 작업 공간
//   node src/server.js service      systemd 사용자 서비스로 등록한다(Linux)
//
// 서버를 꺼도 터미널은 터미널 호스트에서 계속 돈다. 다시 켜면 그대로 붙고,
// 컴퓨터를 다시 켜 터미널이 사라졌으면 돌던 Claude 대화를 이어서 다시 연다.
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createCore, defaultDataDir, lock } = require('./core')
const { createHosting } = require('./hosting')

const dataDir = process.env.MILLER_CODE_DATA || defaultDataDir()
const log = (...args) => console.log(new Date().toLocaleString('sv-SE'), ...args)

function usage() {
  console.log(`사용법: miller-server [start | share <폴더> | unshare <폴더> | list | service]

  start            서버를 켠다(기본)
  share <폴더>     작업 공간을 원격에 공유한다
  unshare <폴더>   공유를 끈다
  list             공유한 작업 공간을 보인다
  service          systemd 사용자 서비스로 등록하고 켠다(Linux)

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
ExecStart=${process.execPath} ${__filename} start
Environment=PATH=${process.env.PATH}
Environment=MILLER_CODE_DATA=${dataDir}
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
  const hosting = createHosting(core)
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
      else log(`원격 서버가 127.0.0.1:${status.port}에서 기다립니다. tailnet에 열려면: tailscale serve --bg ${status.port}`)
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

  // 꺼도 터미널은 남긴다(다시 켜면 붙는다). 끄기 전에 돌던 대화를 적어 둔다.
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      save(core)
      hosting.stop()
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

const [command = 'start', arg] = process.argv.slice(2)
const commands = { start, share: () => share(arg, true), unshare: () => share(arg, false), list, service, help: usage, '--help': usage, '-h': usage }
if (!Object.hasOwn(commands, command)) {
  usage()
  process.exit(1)
}
Promise.resolve(commands[command]()).catch((err) => {
  console.error(err.message)
  process.exit(1)
})
