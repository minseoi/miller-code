// Miller Code의 몸통. Electron 없이 node만으로 돈다.
// 데스크톱 앱(main.js)은 이것을 창에 IPC로 잇고, 헤드리스 서버(server.js)는 원격으로만 연다.
// 작업 공간에 딸린 요청은 모두 첫 인자로 작업 폴더(dir)를 받는다. 지금 열린 폴더 같은 전역 상태는 두지 않는다.
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { STATUSES, readCards, changeCards, terminalFile } = require('../plugin/board')
const { epicsDir, docPath, readEpics, changeEpics, readDoc } = require('../plugin/epics')
const { readDocument, documentPath, saveDocument } = require('./documents')
const { checkName, createEntry, duplicateEntry, entryPath, listDirs, readText, renameEntry } = require('./files')
const git = require('./git')
const { readNames, writeName, titleOf } = require('./names')
const { startHost } = require('./pty-client')
const { listSessions, findSession, liveSessions, sessionStartedIn, readTranscript } = require('./sessions')
const { sendPermission, sendAnswer, sendFollowUp, sendTask, sendMore, sendCancel, checkAnswer } = require('./answer')
const { createScreens, createSizes } = require('./screens')
const { saveTabs, loadTabs } = require('./tabs')
const { trash } = require('./trash')

const pluginDir = path.join(__dirname, '../plugin')
const LOCAL = 'local' // 이 컴퓨터의 창. 원격 기기는 연결마다 다른 이름을 쓴다

// shared/board.ts와 같다(이 파일은 node가 바로 읽어야 해서 TypeScript를 가져오지 않는다).
const cardNumber = (card) => `#${card.id.slice(1)}`
const cardQuestions = (card) => card.questions ?? [{ question: card.question ?? '', options: card.options ?? [] }]

// 데스크톱 앱(Electron의 userData)과 같은 곳. 헤드리스 서버도 같은 카드·탭·에픽을 쓴다.
function defaultDataDir() {
  const home = os.homedir()
  if (process.platform === 'darwin') return path.join(home, 'Library/Application Support/Miller Code')
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData/Roaming'), 'Miller Code')
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Miller Code')
}

// command가 있으면 셸에서 바로 실행하고, 끝나면 같은 탭에 셸을 남겨 오류나 결과를 볼 수 있게 한다.
// 대화형(-i)으로 띄워야 .zshrc의 PATH와 alias를 쓸 수 있다.
function shellArgs(windows, shell, command) {
  if (windows) return command ? ['-NoExit', '-Command', command] : []
  return command ? ['-lic', `${command}\nexec '${shell}' -l`] : ['-l']
}

// 캐시는 사용량에서 뺀다(활성 상태 보기·free의 available처럼).
function memoryUsage() {
  if (process.platform === 'linux') {
    try {
      const info = fs.readFileSync('/proc/meminfo', 'utf8')
      const kb = (key) => Number(info.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'))?.[1])
      const total = kb('MemTotal')
      const available = kb('MemAvailable')
      if (total && Number.isFinite(available)) return { memoryUsed: (total - available) * 1024, memoryTotal: total * 1024 }
    } catch {}
  }
  if (process.getSystemMemoryInfo) { // Electron. macOS의 free에는 캐시가 빠져 있어 늘 꽉 찬 것처럼 보인다
    const memory = process.getSystemMemoryInfo()
    const free = memory.free + (memory.fileBacked ?? 0) + (memory.purgeable ?? 0)
    return { memoryUsed: (memory.total - free) * 1024, memoryTotal: memory.total * 1024 }
  }
  return { memoryUsed: os.totalmem() - os.freemem(), memoryTotal: os.totalmem() }
}

// 같은 데이터 폴더를 두 프로세스(데스크톱 앱과 헤드리스 서버)가 같이 쓰지 않게 잠근다.
// 잠근 프로세스의 번호를 돌려준다. 내가 잠갔으면 null. 죽은 프로세스의 잠금은 가져온다.
function lock(dataDir, owner = process.pid) {
  const file = path.join(dataDir, 'running.lock')
  fs.mkdirSync(dataDir, { recursive: true })
  for (let tries = 0; tries < 3; tries++) {
    try {
      fs.writeFileSync(file, String(owner), { flag: 'wx' })
      process.on('exit', () => { try { if (fs.readFileSync(file, 'utf8') === String(owner)) fs.rmSync(file) } catch {} })
      return null
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
    const holder = Number(fs.readFileSync(file, 'utf8'))
    if (holder === owner) return null
    try {
      process.kill(holder, 0)
      return holder
    } catch (err) {
      if (err.code === 'EPERM') return holder
      fs.rmSync(file, { force: true }) // 죽은 프로세스
    }
  }
  return null
}

// dataDir: 카드·탭·에픽·세션 이름을 두는 곳. nodePath: 플러그인과 터미널 호스트를 돌릴 node(Electron이면 Electron 자신).
function createCore({ dataDir = defaultDataDir(), nodePath = process.execPath } = {}) {
  const events = new EventEmitter() // terminal:data, terminal:exit, terminal:created, terminal:resize, boards:changed, card:status, host:changed
  let nextId = Date.now() // 다시 켜도 살아 있는 터미널의 번호와 겹치지 않게 한다
  const terminals = new Map() // 터미널 id -> { pid, meta }. 터미널 자체는 호스트(pty-host.js)가 들고 있다
  const resuming = new Map() // 터미널 id -> 이어 여는 중인 세션. Claude가 스스로 등록하기 전까지 쓴다.

  const boardsDir = path.join(dataDir, 'boards')
  const tabsDir = path.join(dataDir, 'tabs')
  const namesFile = path.join(dataDir, 'session-names.json')
  const epicDir = (dir) => epicsDir(path.join(dataDir, 'epics'), dir)
  const terminalName = (id) => String(id)
  const hostFile = path.join(dataDir, 'host.json')

  // ── 이 컴퓨터의 설정 ── 원격에 공유한 작업 공간, 원격에서 새 Claude를 켤 때 쓸 프로그램
  function hostSettings() {
    let saved = {}
    try { saved = JSON.parse(fs.readFileSync(hostFile, 'utf8')) } catch {}
    return { claudeProgram: 'claude', shared: [], remote: false, relay: null, httpsPort: 443, ...saved }
  }
  function changeHost(change) {
    const next = { ...hostSettings(), ...change }
    fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(`${hostFile}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 }) // 릴레이 비밀값이 들어 있다
    fs.renameSync(`${hostFile}.tmp`, hostFile)
    events.emit('host:changed', next)
    return next
  }
  const isShared = (dir) => typeof dir === 'string' && hostSettings().shared.includes(dir)
  async function share(dir, on) {
    const resolved = await fs.promises.realpath(dir)
    if (!(await fs.promises.stat(resolved)).isDirectory()) throw new Error('폴더가 아닙니다')
    const shared = hostSettings().shared.filter((d) => d !== resolved)
    changeHost({ shared: on ? [...shared, resolved] : shared })
    return resolved
  }
  // 계정 추가처럼 claude를 따로 돌릴 때 쓸 실행 파일. 설정한 프로그램이 명령줄이면 기본 claude를 쓴다.
  const claudeBin = () => {
    const program = hostSettings().claudeProgram || 'claude'
    return /^\S*claude\S*$/i.test(program) ? program : 'claude'
  }
  const claudeCommand = () => {
    const program = hostSettings().claudeProgram || 'claude'
    return /claude/i.test(program) ? `${program} --dangerously-skip-permissions` : program
  }

  // ── 화면과 크기 ── 터미널마다 화면을 따라 그리고, 여러 기기가 보면 마지막으로 입력한 기기의 크기를 따른다.
  const screens = createScreens()
  const sizes = createSizes({
    current: (id) => screens.size(id),
    apply: (id, cols, rows) => {
      hostSend('resize', { id, cols, rows })
      screens.resize(id, cols, rows)
      events.emit('terminal:resize', id, cols, rows)
    },
  })

  // ── 터미널 호스트 ──
  // 터미널을 이 프로세스 밖의 호스트가 들고 있어, 다시 켜도 안에서 돌던 Claude가 이어서 돈다.
  let host = null // 호스트 연결(Promise)
  // 윈도우는 유닉스 소켓 파일을 임시 폴더에 만들 수 없다(권한 오류). 이름 있는 파이프를 쓴다.
  const hostId = `miller-code-${require('node:crypto').createHash('sha256').update(dataDir).digest('hex').slice(0, 12)}`
  const hostSocket = process.platform === 'win32' ? `\\\\.\\pipe\\${hostId}` : path.join(os.tmpdir(), `${hostId}.sock`)

  function terminalExited(id) {
    terminals.delete(id)
    resuming.delete(id)
    screens.close(id)
    sizes.forgetTerminal(id)
    fs.rmSync(terminalFile(boardsDir, terminalName(id)), { force: true })
    events.emit('terminal:exit', id)
  }

  function ensureHost() {
    host ??= startHost(hostSocket, path.join(dataDir, 'pty-host.log'), {
      onMessage: (message) => {
        if (message.type === 'data') {
          if (!screens.has(message.id)) screens.open(message.id) // 만든다는 답보다 출력이 먼저 올 수 있다
          events.emit('terminal:data', message.id, message.data, screens.write(message.id, message.data))
        }
        else if (message.type === 'exit') terminalExited(message.id)
      },
      onClose: () => {
        host = null
        for (const id of [...terminals.keys()]) terminalExited(id)
      },
    }, nodePath).then(async (connection) => {
      for (const t of await connection.call('list')) {
        terminals.set(t.id, { pid: t.pid, meta: t.meta })
        // 앞서 돌던 터미널의 화면은 최근 출력으로 되살린다.
        const replay = await connection.call('replay', { id: t.id }).catch(() => null)
        screens.open(t.id, typeof replay === 'string' ? { data: replay } : replay ?? {})
      }
      return connection
    }).catch((err) => {
      host = null
      throw err
    })
    return host
  }
  const hostSend = (type, payload) => host?.then((connection) => connection.send(type, payload)).catch(() => {})

  function killAll(signal) {
    for (const id of terminals.keys()) hostSend('kill', { id, signal })
  }

  // 모두 끝난 걸 확인하고 돌아온다(터미널별 보드 파일도 이때 지운다). 종료 신호를 무시하는 프로세스는 1.5초 뒤 강제로 끈다.
  async function killAllAndWait() {
    killAll()
    const started = Date.now()
    while (terminals.size) {
      await new Promise((done) => setTimeout(done, 20))
      if (process.platform !== 'win32' && Date.now() - started > 1500) killAll('SIGKILL')
    }
  }

  // ── 세션 ──

  // 터미널 id -> 그 안에서 지금 돌고 있는 Claude 세션 { id, cwd }
  function currentSessions() {
    const live = liveSessions([...terminals.values()].map((term) => term.pid))
    const current = new Map()
    for (const [id, term] of terminals) {
      const starting = resuming.get(id)
      if (live.has(term.pid) || Date.now() > starting?.until) resuming.delete(id)
      const session = live.get(term.pid) ?? resuming.get(id)?.session
      if (session) current.set(id, session)
    }
    return current
  }

  // 세션 목록에는 Miller Code 탭에 열린 세션만 넣는다.
  // 대화 파일은 첫 메시지 뒤에 생기므로, 아직 대화가 없는 세션은 제목 없이 따로 넣는다.
  async function openSessions(dir, current, names) {
    if (!dir) return []
    const cwd = dir.normalize('NFC')
    const open = [...current.values()].filter((s) => s.cwd?.normalize('NFC') === cwd)
    const listed = (await listSessions(dir, names)).filter((s) => open.some((o) => o.id === s.id))
    for (const session of open) {
      if (!listed.some((s) => s.id === session.id)) listed.unshift({ id: session.id, title: titleOf(names, session.id, null) || '새 세션', updatedAt: Date.now() })
    }
    return listed
  }

  // 확인할 카드 수: 결정 필요, 안 읽은 완료
  function countCards(session) {
    const cards = readCards(boardsDir, session)
    const count = (f) => cards.filter(f).length
    return {
      waiting: count((c) => c.status === 'waiting'), working: count((c) => c.status === 'working'), done: count((c) => c.status === 'done'),
      decisions: count((c) => c.status === 'needs_decision'), unread: count((c) => c.status === 'done' && !c.read),
    }
  }

  // 사이드바와 탭 이름이 어긋나지 않도록 한 번에 함께 돌려준다.
  async function sessionList(dir) {
    const names = readNames(namesFile)
    const current = currentSessions()
    const tabs = await Promise.all([...current].map(async ([id, session]) =>
      [id, { session: session.id, title: titleOf(names, session.id, await findSession(session)) }]))
    const sessions = (await openSessions(dir, current, names)).map((session) => ({ ...session, ...countCards(session.id) }))
    // 확인할 것이 있는 세션을 위로 올린다. 결정 필요 → 안 읽은 완료 → 나머지, 같은 무리 안에서는 최신순 그대로.
    const rank = (s) => (s.decisions ? 0 : s.unread ? 1 : 2)
    sessions.sort((a, b) => rank(a) - rank(b))
    const epics = dir ? readEpics(epicDir(dir)) : { epics: [], sessions: {} }
    return { folder: dir && path.basename(dir), sessions: sessions.map((s) => ({ ...s, epic: epics.sessions[s.id] ?? null })), tabs: Object.fromEntries(tabs), epics: epics.epics }
  }

  // 세션 목록에서 이름 바꾸기. 탭에 열려 있지 않아도 된다.
  async function renameSession(dir, id, name) {
    if (!/^[\w-]+$/.test(id)) throw new Error('잘못된 세션 ID입니다')
    writeName(namesFile, id, String(name).trim().slice(0, 80), (await findSession({ id, cwd: dir }))?.customTitle)
  }

  // ── 에픽 ──
  const epicTitle = (data, title, except) => {
    const name = checkName(title).slice(0, 80)
    if (data.epics.some((e) => e.id !== except && e.title.toLowerCase() === name.toLowerCase())) throw new Error('같은 이름의 에픽이 있습니다')
    return name
  }
  const epicActions = {
    add: (dir, title) => changeEpics(epicDir(dir), (data) => {
      const epic = { id: crypto.randomUUID().slice(0, 8), title: epicTitle(data, title) }
      fs.mkdirSync(epicDir(dir), { recursive: true })
      fs.writeFileSync(docPath(epicDir(dir), epic), `# ${epic.title}\n\n`, { flag: 'wx' })
      data.epics.push(epic)
      return epic
    }),
    rename: (dir, id, title) => changeEpics(epicDir(dir), (data) => {
      const epic = data.epics.find((e) => e.id === id)
      if (!epic) throw new Error('없는 에픽입니다')
      const name = epicTitle(data, title, id)
      fs.renameSync(docPath(epicDir(dir), epic), docPath(epicDir(dir), { title: name }))
      epic.title = name
    }),
    remove: (dir, id) => changeEpics(epicDir(dir), (data) => {
      const epic = data.epics.find((e) => e.id === id)
      if (!epic) return
      fs.rmSync(docPath(epicDir(dir), epic), { force: true })
      data.epics = data.epics.filter((e) => e !== epic)
      for (const [session, epicId] of Object.entries(data.sessions)) if (epicId === id) delete data.sessions[session]
    }),
    close: (dir, id, closed) => changeEpics(epicDir(dir), (data) => {
      const epic = data.epics.find((e) => e.id === id)
      if (!epic) throw new Error('없는 에픽입니다')
      if (closed) epic.closed = true
      else delete epic.closed
    }),
    assign: (dir, session, id) => changeEpics(epicDir(dir), (data) => {
      if (id && !data.epics.some((e) => e.id === id)) throw new Error('없는 에픽입니다')
      if (id) data.sessions[session] = id
      else delete data.sessions[session]
    }),
    doc: (dir, id) => {
      const epic = readEpics(epicDir(dir)).epics.find((e) => e.id === id)
      return epic && docPath(epicDir(dir), epic)
    },
    // 안내 문서의 내용. 휴대폰처럼 데이터 폴더의 파일을 직접 못 여는 곳에서 읽는다(문서가 없으면 빈 글).
    read: (dir, id) => {
      const epic = readEpics(epicDir(dir)).epics.find((e) => e.id === id)
      if (!epic) throw new Error('없는 에픽입니다')
      return readDoc(epicDir(dir), epic)
    },
  }

  // ── Git ──
  async function runGit(dir, action, ...args) {
    if (!Object.hasOwn(git.actions, action)) throw new Error('알 수 없는 Git 작업입니다')
    try {
      return { value: await git.actions[action](dir, ...args) }
    } catch (err) {
      return { error: err.message }
    }
  }

  // ── 터미널 ──
  // client는 만든 기기. 만든 기기는 돌려받은 번호로 탭을 열고, 다른 기기는 terminal:created 알림을 받아 붙인다.
  async function createTerminal(dir, { command, resume, cwd, epic, kind } = {}, client = LOCAL) {
    if (!dir) throw new Error('열린 작업 공간이 없습니다')
    const asked = command
    if (resume && !await findSession({ id: resume, cwd: cwd ?? dir })) resume = undefined // 아직 대화가 없던 세션은 새로 시작한다
    // 실행 명령을 다른 도구로 바꿨다면 모르는 옵션이 되므로 claude일 때만 붙인다.
    if (command && /claude/i.test(command)) command += ` --plugin-dir '${pluginDir.replaceAll("'", "'\\''")}'`
    if (resume) {
      if (!/^[\w-]+$/.test(resume)) throw new Error('잘못된 세션 ID입니다')
      command = `${command} --resume ${resume}`
    }
    const windows = process.platform === 'win32'
    const shell = windows ? 'powershell.exe' : process.env.SHELL || os.userInfo().shell || '/bin/sh'
    let id = nextId++
    // 탭 저장 전에 앱이 꺼져도 다시 붙일 수 있게. command는 헤드리스 서버가 다시 켤 때 쓴다(플러그인 옵션을 붙이기 전).
    const meta = { space: dir, kind: typeof kind === 'string' ? kind : '터미널', ...(typeof asked === 'string' && { command: asked }) }
    // Finder에서 실행하면 PATH와 LANG이 비어 있으므로 로그인 셸로 띄우고 UTF-8을 보장한다.
    const created = await (await ensureHost()).call('create', {
      id, meta, file: shell, args: shellArgs(windows, shell, command),
      cwd: cwd && fs.existsSync(cwd) ? cwd : dir,
      env: { ...process.env, LANG: process.env.LANG || 'en_US.UTF-8', COLORTERM: 'truecolor',
        // 플러그인이 쓴다. node가 따로 없어도 되도록 앱이면 Electron을 node로 실행한다.
        MILLER_CODE_NODE: nodePath, MILLER_CODE_BOARDS: boardsDir, MILLER_CODE_TERMINAL: terminalName(id),
        MILLER_CODE_EPICS: epicDir(dir), MILLER_CODE_EPIC: /^[\w-]+$/.test(epic ?? '') ? epic : '' },
    })
    id = created.id // 처음 버전의 호스트는 번호를 스스로 정한다
    terminals.set(id, { pid: created.pid, meta })
    if (!screens.has(id)) screens.open(id) // 출력이 먼저 와서 열렸을 수도 있다
    if (resume) resuming.set(id, { session: { id: resume, cwd: cwd ?? dir }, until: Date.now() + 20000 })
    events.emit('terminal:created', id, meta, client)
    return id
  }

  // 다시 켠 뒤 살아 있는 터미널에 다시 붙는다. 화면을 되살릴 최근 출력을 돌려주고, 끝난 터미널이면 null
  async function attachTerminal(id) {
    if (!terminals.has(id)) return null
    const replay = await (await ensureHost()).call('replay', { id })
    return typeof replay === 'string' ? { data: replay } : replay // 처음 버전의 호스트는 크기 없이 출력만 준다
  }

  // 세션이 이 작업 공간의 것인가: 이 공간의 탭에서 돌고 있거나, 이 폴더에서 시작한 대화
  const sessionIn = (dir, session) => !!dir && ([...currentSessions()].some(([id, s]) => s.id === session && terminals.get(id)?.meta?.space === dir) || sessionStartedIn(dir, session))
  const terminalOf = (session) => [...currentSessions()].find(([, s]) => s.id === session)?.[0]

  // 세션을 탭으로 연다. 이미 어느 터미널에서 돌고 있으면 그 터미널을 돌려준다.
  async function openSession(dir, session, client = LOCAL) {
    if (!/^[\w-]+$/.test(session)) throw new Error('잘못된 세션 ID입니다')
    return terminalOf(session) ?? createTerminal(dir, { command: claudeCommand(), resume: session, kind: 'Claude' }, client)
  }

  // 터미널이 실제로 끝날 때까지(최대 3초) 기다린 뒤 돌아온다. 바로 돌아오면 휴대폰이 목록을 다시 읽을 때
  // 아직 살아 있는 세션이 그대로 보여 닫기가 안 된 것처럼 보인다.
  async function closeSession(_dir, session) {
    const ids = [...currentSessions()].filter(([, s]) => s.id === session).map(([id]) => id)
    for (const id of ids) hostSend('kill', { id })
    for (let waited = 0; waited < 3000 && ids.some((id) => terminals.has(id)); waited += 100) await new Promise((r) => setTimeout(r, 100))
  }

  // 결정 필요 카드에 답한다. 그 세션이 돌고 있는 터미널의 화면을 읽어 선택창에 누른다.
  async function answer(_dir, session, cardId, picks, texts) {
    const card = readCards(boardsDir, session).find((c) => c.id === cardId)
    if (card?.status !== 'needs_decision' || !card.question && !card.questions) throw new Error('결정을 기다리는 카드가 아닙니다')
    const questions = cardQuestions(card)
    const checked = checkAnswer(questions, picks, texts)
    const id = terminalOf(session)
    if (id === undefined) throw new Error('이 대화가 탭에 열려 있지 않아 답을 보낼 수 없습니다.')
    await screens.settle(id)
    if (card.permission) {
      // 도구 승인창: 번호를 눌러 넣고 카드를 바로 작업 중으로 돌린다(훅도 도구가 돌면 같은 일을 한다).
      const choice = card.options?.[checked.picks[0][0]] ?? ''
      const text = checked.texts[0].trim()
      if (!choice && !text) throw new Error('답을 골라 주세요')
      await sendPermission({ lines: () => screens.lines(id), press: async (keys) => { hostSend('write', { id, data: keys }); await screens.settle(id) } }, choice, text)
      changeCards(boardsDir, session, (cards) => {
        const c = cards.find((x) => x.id === cardId)
        if (!c?.permission) return
        Object.assign(c, { status: 'working', answer: text ? `거부: ${text}` : choice })
        delete c.permission
      })
      return
    }
    await sendAnswer({
      lines: () => screens.lines(id),
      press: async (keys) => { hostSend('write', { id, data: keys }); await screens.settle(id) },
    }, cardNumber(card), questions, checked.picks, checked.texts)
  }

  // 완료 카드에 추가 작업을 보낸다. 그 세션의 터미널에 메시지로 넣는다.
  async function followUp(_dir, session, cardId, text) {
    const card = readCards(boardsDir, session).find((c) => c.id === cardId)
    if (card?.status !== 'done') throw new Error('완료된 카드가 아닙니다')
    if (typeof text !== 'string') throw new Error('잘못된 내용입니다')
    const id = terminalOf(session)
    if (id === undefined) throw new Error('이 대화가 탭에 열려 있지 않아 보낼 수 없습니다.')
    await screens.settle(id)
    await sendFollowUp({ press: async (keys) => { hostSend('write', { id, data: keys }); await screens.settle(id) } }, cardNumber(card), text)
  }

  // 보드에서 새 작업을 더한다. 그 세션의 Claude에게 메시지로 보내면 훅이 카드를 만든다.
  async function addTask(_dir, session, text) {
    if (typeof text !== 'string') throw new Error('잘못된 내용입니다')
    const id = terminalOf(session)
    if (id === undefined) throw new Error('이 대화가 탭에 열려 있지 않아 보낼 수 없습니다.')
    await screens.settle(id)
    await sendTask({ press: async (keys) => { hostSend('write', { id, data: keys }); await screens.settle(id) } }, text)
  }

  // 대기·작업 중 카드에 요청을 보충한다(훅이 그 카드에 덧붙인다).
  async function addRequest(_dir, session, cardId, text) {
    const card = readCards(boardsDir, session).find((c) => c.id === cardId)
    if (!card || card.status === 'done') throw new Error('진행 중인 카드가 아닙니다')
    if (typeof text !== 'string') throw new Error('잘못된 내용입니다')
    const id = terminalOf(session)
    if (id === undefined) throw new Error('이 대화가 탭에 열려 있지 않아 보낼 수 없습니다.')
    await screens.settle(id)
    await sendMore({ press: async (keys) => { hostSend('write', { id, data: keys }); await screens.settle(id) } }, cardNumber(card), text)
  }

  // 작업을 취소하고 카드를 지운다. Claude가 돌고 있으면 하던 일을 끊고 취소를 알린다.
  async function cancelCard(_dir, session, cardId) {
    const card = readCards(boardsDir, session).find((c) => c.id === cardId)
    if (!card) return
    if (card.status === 'done') throw new Error('끝난 카드는 취소할 수 없습니다')
    changeCards(boardsDir, session, (cards) => {
      const at = cards.findIndex((c) => c.id === cardId)
      if (at >= 0) cards.splice(at, 1)
      for (const c of cards) if (c.followUps) c.followUps = c.followUps.filter((f) => f !== cardId)
    })
    const id = terminalOf(session)
    if (id === undefined) return // Claude가 꺼져 있으면 카드만 지운다
    await screens.settle(id)
    await sendCancel({ press: async (keys) => { hostSend('write', { id, data: keys }); await screens.settle(id) } }, cardNumber(card), card.status !== 'waiting')
  }

  // ── 시스템 ──
  // CPU는 지난번에 물은 뒤로의 비율이다. 묻는 쪽(이 화면, 원격 기기)마다 지난 값을 따로 둬야 서로 구간을 깎아 먹지 않는다.
  const localCpu = { idle: 0, total: 0 }
  function usage(lastCpu = localCpu) {
    let idle = 0
    let total = 0
    for (const { times } of os.cpus()) {
      idle += times.idle
      total += times.user + times.nice + times.sys + times.idle + times.irq
    }
    const cpu = 1 - (idle - lastCpu.idle) / (total - lastCpu.total || 1)
    Object.assign(lastCpu, { idle, total })
    return { cpu, ...memoryUsage() }
  }

  // 요청 이름 -> 처리 함수. 데스크톱 IPC와 원격이 같은 이름을 쓴다.
  const handlers = {
    // 작업 공간 목록의 배지. 공간마다 그 폴더 세션들의 카드 수를 더한다.
    'spaces:counts': (folders) => Promise.all(folders.map(async (dir) => {
      const total = { decisions: 0, unread: 0 }
      for (const session of await openSessions(dir, currentSessions(), {}).catch(() => [])) {
        const count = countCards(session.id)
        total.decisions += count.decisions
        total.unread += count.unread
      }
      return total
    })),
    'claude:account': () => require('./claude-account').claudeAccount(),
    // 계정 바꾸기: 저장한 계정 목록, 지금 계정 저장, 그 계정으로 바꾸기, 지우기
    'claude:accounts': (action = 'list', id, code) => {
      const accounts = require('./claude-account').claudeAccounts(dataDir)
      if (action === 'list') return accounts.list()
      if (action === 'save') return accounts.save()
      if (action === 'use') return accounts.use(String(id))
      if (action === 'remove') return accounts.remove(String(id))
      if (action === 'login') return accounts.startLogin(claudeBin())
      if (action === 'login-code') return accounts.finishLogin(String(id), code)
      if (action === 'login-cancel') return accounts.cancelLogin(String(id))
      throw new Error('알 수 없는 요청입니다')
    },
    'sessions:list': sessionList,
    'sessions:transcript': (dir, session, from) => readTranscript(dir, session, from),
    'sessions:open': openSession,
    'sessions:new': (dir, epic, client = LOCAL) => createTerminal(dir, { command: claudeCommand(), epic: epic || undefined, kind: 'Claude' }, client),
    'sessions:close': closeSession,
    'sessions:rename-session': renameSession,
    // 탭에서 Claude가 돌고 있으면 세션 이름을 바꾸고 true를 돌려준다.
    'sessions:rename': async (_dir, terminalId, name) => {
      const session = currentSessions().get(terminalId)
      if (!session) return false
      writeName(namesFile, session.id, String(name), (await findSession(session))?.customTitle)
      return true
    },
    ...Object.fromEntries(Object.entries(epicActions).map(([name, fn]) => [`epics:${name}`, fn])),

    // ── 칸반보드 ── Claude를 켤 때 붙이는 플러그인이 카드를 만들고 옮긴다. 사용자는 상태를 바꾸지 않는다(읽음, 답, 추가 작업만).
    'board:load': (_dir, session) => readCards(boardsDir, session),
    'board:read': (_dir, session, id) => changeCards(boardsDir, session, (cards) => {
      const card = cards.find((c) => c.id === id)
      if (card?.status === 'done') card.read = true
    }),
    'board:read-all': (_dir, session) => changeCards(boardsDir, session, (cards) => {
      for (const card of cards) if (card.status === 'done') card.read = true
    }),
    'board:answer': answer,
    'board:follow-up': followUp,
    'board:add-task': addTask,
    'board:add-request': addRequest,
    'board:cancel': cancelCard,

    // ── 파일 ──
    'files:list': (dir, dirs) => (dir ? listDirs(dir, Array.isArray(dirs) ? dirs : ['']) : {}),
    'files:read': (dir, file) => readText(dir, file).then((value) => ({ value, file: entryPath(dir, file) }), (err) => ({ error: err.code ? '파일을 읽지 못했습니다' : err.message })),
    'files:create': (dir, parent, name, isFolder) => createEntry(dir, parent, name, isFolder).then(() => ({}), (err) => ({ error: err.message })),
    'files:rename': (dir, file, name) => renameEntry(dir, file, name).catch((err) => ({ error: err.message })),
    'files:duplicate': (dir, file) => duplicateEntry(dir, file).catch((err) => ({ error: err.message })),
    'files:path': (dir, file) => entryPath(dir, file),
    // 다른 컴퓨터에서 붙여 넣은 이미지. 이 컴퓨터의 임시 폴더에 두고 경로를 돌려준다(Claude에 경로로 붙인다).
    'files:upload': async (_dir, base64, ext = 'png') => {
      if (typeof base64 !== 'string' || !/^[a-z0-9]{1,5}$/i.test(ext)) throw new Error('잘못된 파일입니다')
      const data = Buffer.from(base64, 'base64')
      if (!data.length || data.length > 20 * 1024 * 1024) throw new Error('20MB보다 큰 파일은 붙여 넣을 수 없습니다')
      const dir = path.join(os.tmpdir(), `miller-code-images-${os.userInfo().uid}`)
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 })
      const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 6)}.${ext.toLowerCase()}`)
      await fs.promises.writeFile(file, data, { mode: 0o600 })
      return file
    },
    'files:trash': async (dir, file) => {
      try {
        const target = entryPath(dir, file)
        await trash(target)
        return { target }
      } catch (err) {
        console.error(err)
        return { error: '삭제하지 못했습니다' }
      }
    },

    // ── 텍스트 탭 ──
    'document:read': (_dir, file) => readDocument(file).catch(() => null),
    'document:save': async (_dir, { dir, name, ...options }) => {
      try {
        return await saveDocument({ ...options, file: options.file ?? documentPath(dir, name) })
      } catch (err) {
        if (err.code) console.error(err)
        return { error: err.code ? '이 위치에 저장하지 못했습니다' : err.message }
      }
    },

    git: runGit,

    // ── 터미널 ──
    'terminal:create': createTerminal,
    'terminal:attach': attachTerminal,
    // client는 입력하거나 크기를 알린 기기. 이 컴퓨터의 창이면 비워 둔다.
    'terminal:write': (id, data, client = LOCAL) => {
      if (typeof data !== 'string') return
      sizes.input(id, client)
      hostSend('write', { id, data })
    },
    'terminal:resize': (id, cols, rows, client = LOCAL) => sizes.resize(id, cols, rows, client),
    'terminal:claim': (id, client = LOCAL) => sizes.claim(id, client), // '내 화면 크기로 복원'
    'terminal:size': (id) => screens.size(id) ?? null,
    'terminal:snapshot': (id) => screens.snapshot(id),
    'terminal:kill': (id) => { hostSend('kill', { id }) },

    // ── 탭 ── states: 작업 폴더 -> { active, floatActive, floatOpen, tabs }
    'tabs:load': (dir) => loadTabs(tabsDir, dir, terminals, new Set([...currentSessions().values()].map((s) => s.id))),
    'tabs:save': (states) => {
      const current = currentSessions()
      for (const [target, { tabs, ...state }] of Object.entries(states)) {
        saveTabs(tabsDir, target, { ...state, tabs: tabs.map(({ id, ...tab }) => ({ ...tab, session: current.get(id), terminal: terminals.has(id) ? id : undefined })) })
      }
    },

    'system:usage': () => usage(),

    'host:get': hostSettings,
    'host:set': (change) => changeHost(Object.fromEntries(Object.entries(change ?? {}).filter(([key]) => ['claudeProgram', 'remote', 'relay', 'httpsPort'].includes(key)))),
    'host:share': share,
  }

  // 카드가 바뀌면 알린다(훅과 MCP 서버가 다른 프로세스에서 파일을 고친다).
  function watchBoards() {
    fs.mkdirSync(boardsDir, { recursive: true })
    for (const file of fs.readdirSync(boardsDir)) if (file.endsWith('.json')) statuses.set(file.slice(0, -5), statusesOf(file.slice(0, -5)))
    return fs.watch(boardsDir, (_event, file) => {
      if (file?.endsWith('.webopen')) return takeWebOpen(path.join(boardsDir, file))
      if (file?.endsWith('.json')) checkStatuses(file.slice(0, -5))
      events.emit('boards:changed')
    })
  }

  // ── 알림 ── 카드가 완료나 결정 필요로 바뀌면 card:status(알림 내용)를 낸다. 켤 때 있던 상태는 알리지 않는다.
  const statuses = new Map() // 세션 -> Map(카드 id -> 상태)
  const checking = new Map() // 세션 -> 타이머. 한 번 쓸 때 알림이 여러 번 와서 잠깐 모은다
  const statusesOf = (session) => { try { return new Map(readCards(boardsDir, session).map((c) => [c.id, c.status])) } catch { return null } }
  function checkStatuses(session) {
    if (!/^[\w-]+$/.test(session)) return
    clearTimeout(checking.get(session))
    checking.set(session, setTimeout(() => {
      checking.delete(session)
      let cards
      try { cards = readCards(boardsDir, session) } catch { return } // 쓰는 중이면 다음 알림에서 본다
      const before = statuses.get(session) ?? new Map()
      statuses.set(session, new Map(cards.map((c) => [c.id, c.status])))
      for (const card of cards) {
        if ((card.status === 'done' || card.status === 'needs_decision') && before.get(card.id) !== card.status) cardNotice(session, card).then((notice) => events.emit('card:status', notice), () => {})
      }
    }, 150))
  }
  // 세션이 돌고 있는 작업 공간. 탭에 없으면 Claude가 그 폴더에서 시작한 세션인지 본다.
  // 다른 컴퓨터에서 도는 세션(runners.js)은 그 세션을 맡긴 이 컴퓨터의 작업 공간으로 본다.
  let remoteSpaceOf = () => null
  const spaceOfSession = (session) => {
    const id = terminalOf(session)
    return terminals.get(id)?.meta?.space ?? hostSettings().shared.find((dir) => sessionStartedIn(dir, session)) ?? remoteSpaceOf(session) ?? null
  }
  async function cardNotice(session, card) {
    const space = spaceOfSession(session)
    const title = titleOf(readNames(namesFile), session, space ? await findSession({ id: session, cwd: space }) : null) || '세션'
    const deciding = card.status === 'needs_decision'
    const detail = deciding ? cardQuestions(card).map((q) => q.question).filter(Boolean).join(' / ') : card.result ?? ''
    return {
      space, session, card: card.id, status: card.status,
      title: `${deciding ? '결정 필요' : '완료'} · ${card.title}`,
      body: `${title} ${cardNumber(card)}${detail ? `\n${detail.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`,
    }
  }

  // Claude가 웹 탭을 열어 달라고 한 요청(plugin/server.js의 open_web_tab). 읽고 지운 뒤 그 터미널을 보여 주는 화면에 알린다.
  function takeWebOpen(file) {
    let request
    try {
      request = JSON.parse(fs.readFileSync(file, 'utf8'))
      fs.rmSync(file, { force: true })
    } catch {
      return // 지운 뒤에 온 알림이거나 쓰는 중이다
    }
    const id = Number(request.terminal)
    if (!Number.isInteger(id) || typeof request.url !== 'string' || !/^https?:\/\//i.test(request.url)) return
    events.emit('web:open', id, { url: request.url, mobile: request.mobile === true })
  }

  return {
    dataDir, boardsDir, pluginDir, events, handlers, terminals, screens, sizes,
    ensureHost, hostSend, killAll, killAllAndWait, currentSessions, terminalOf, sessionIn, epicActions, renameSession, runGit, watchBoards,
    hostSettings, changeHost, isShared, share, usage,
    setRemoteSpaces: (find) => { remoteSpaceOf = find },
  }
}

module.exports = { createCore, defaultDataDir, lock, pluginDir, LOCAL }
