// 터미널마다 화면을 하나씩 따라 그려 둔다(헤드리스 xterm). 창이 없어도
// 새로 붙는 기기에 지금 화면을 주고, Claude 선택창을 읽어 결정에 답할 수 있다.
const { Terminal } = require('@xterm/headless')
const { SerializeAddon } = require('@xterm/addon-serialize')

const SCROLLBACK = 1000

function createScreens() {
  const screens = new Map() // 터미널 id -> { term, serialize, seq, parsed }

  function open(id, { cols = 80, rows = 24, data = '' } = {}) {
    close(id)
    const term = new Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true })
    const serialize = new SerializeAddon()
    term.loadAddon(serialize)
    const screen = { term, serialize, seq: 0, parsed: 0 }
    screens.set(id, screen)
    if (data) write(id, data)
  }

  // 출력 조각마다 번호를 매긴다. 화면을 찍을 때 몇 번까지 담겼는지 함께 주면, 붙는 기기가 그 뒤 조각만 잇는다.
  function write(id, data) {
    const screen = screens.get(id)
    if (!screen) return 0
    const seq = ++screen.seq
    screen.term.write(data, () => { screen.parsed = seq })
    return seq
  }

  function resize(id, cols, rows) {
    try { screens.get(id)?.term.resize(cols, rows) } catch {}
  }

  function close(id) {
    screens.get(id)?.term.dispose()
    screens.delete(id)
  }

  const size = (id) => {
    const term = screens.get(id)?.term
    return term && { cols: term.cols, rows: term.rows }
  }

  // 아직 그리지 않은 출력까지 반영한 뒤 찍는다.
  async function snapshot(id) {
    const screen = screens.get(id)
    if (!screen) return null
    await new Promise((done) => screen.term.write('', done))
    return { data: screen.serialize.serialize({ scrollback: SCROLLBACK }), cols: screen.term.cols, rows: screen.term.rows, seq: screen.parsed }
  }

  // 지금 보이는 줄들(빈 줄 제외). 결정에 답할 때 선택창을 읽는다.
  function lines(id) {
    const term = screens.get(id)?.term
    if (!term) return []
    const { active } = term.buffer
    return Array.from({ length: term.rows }, (_, i) => active.getLine(active.baseY + i)?.translateToString(true).trim() ?? '').filter(Boolean)
  }

  // 쌓인 출력을 모두 그린 뒤 돌아온다.
  const settle = (id) => new Promise((done) => (screens.has(id) ? screens.get(id).term.write('', done) : done()))

  return { open, write, resize, close, size, snapshot, lines, settle, has: (id) => screens.has(id) }
}

// 터미널 크기: 여러 기기가 한 터미널을 같이 보면 마지막으로 입력한 기기의 크기를 따른다.
// 기기마다 원하는 크기를 기억해 두었다가, 그 기기가 입력하면(또는 되찾으면) 그 크기로 바꾼다.
function createSizes({ apply, current }) {
  const owners = new Map() // 터미널 id -> 크기를 정하는 기기
  const wanted = new Map() // 기기 -> (터미널 id -> { cols, rows })

  const valid = (n) => Number.isInteger(n) && n >= 2 && n <= 1000
  const want = (client, id) => wanted.get(client)?.get(id)

  function take(id, client) {
    owners.set(id, client)
    const size = want(client, id)
    const now = current(id)
    if (size && (!now || now.cols !== size.cols || now.rows !== size.rows)) apply(id, size.cols, size.rows)
  }

  return {
    // 기기가 자기 화면에 맞는 크기를 알린다. 크기를 정하는 기기(처음이면 그 기기가 맡는다)일 때만 바꾼다.
    resize(id, cols, rows, client) {
      if (!valid(cols) || !valid(rows)) return
      if (!wanted.has(client)) wanted.set(client, new Map())
      wanted.get(client).set(id, { cols, rows })
      if (!owners.has(id) || owners.get(id) === client) take(id, client)
    },
    // 입력한 기기가 크기를 가져간다.
    input(id, client) {
      if (owners.get(id) !== client) take(id, client)
    },
    // '내 화면 크기로 복원'
    claim: take,
    owner: (id) => owners.get(id),
    forgetTerminal(id) {
      owners.delete(id)
      for (const sizes of wanted.values()) sizes.delete(id)
    },
    // 끊긴 기기. 맡던 터미널은 다음에 크기를 알리거나 입력하는 기기가 맡는다.
    forgetClient(client) {
      wanted.delete(client)
      for (const [id, owner] of owners) if (owner === client) owners.delete(id)
    },
  }
}

module.exports = { createScreens, createSizes }
