// Claude에게 카드 도구를 주는 MCP 서버(stdio, 줄 단위 JSON-RPC).
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const { STATUSES, changeCards, addCard, toTop, terminalFile } = require('./board')

const { MILLER_CODE_BOARDS: dir, MILLER_CODE_TERMINAL: terminal } = process.env

const text = { type: 'string' }
const TOOLS = [
  {
    name: 'create_card',
    description: 'Add one more card. Each user message already has its own card, so use this only for extra, unrelated jobs in one message. It starts as "waiting". Returns the card id.',
    inputSchema: {
      type: 'object',
      properties: { title: text, description: { ...text, description: 'What was asked and what done looks like' } },
      required: ['title', 'description'],
    },
  },
  {
    name: 'open_web_tab',
    description: 'Open a web page (such as a dev server) as a web tab in the Miller Code window that shows this terminal, so the user can see it. Use http://localhost:<port> for a server running on this machine: if the user is viewing from another computer, Miller Code points it at this machine. Set mobile to show it phone-sized with touch.',
    inputSchema: {
      type: 'object',
      properties: { url: { ...text, description: 'http(s) address, e.g. http://localhost:8099' }, mobile: { type: 'boolean', description: 'Show phone-sized (390 wide) with touch' } },
      required: ['url'],
    },
  },
  {
    name: 'update_card',
    description: 'Move a card or update it. "needs_decision" requires question and context; "done" requires result. Work that ends with choices for the user to pick (drafts, alternatives) is "needs_decision", not "done".',
    inputSchema: {
      type: 'object',
      properties: {
        id: text,
        title: { ...text, description: 'Short title replacing the raw user message' },
        status: { type: 'string', enum: Object.keys(STATUSES) },
        plan: { ...text, description: 'What you are about to do, a few short lines the user reads to see what is going on. Required when a card is working and has no plan yet.' },
        question: { ...text, description: 'What the user must decide, as one clear question' },
        context: { ...text, description: 'Required with needs_decision. Markdown the user reads to decide without asking you anything: what you were doing and why you stopped, what you found (facts, numbers, file names), what each choice changes, and which you recommend and why.' },
        options: { type: 'array', items: text, description: 'Short labels for the choices. Put "(추천)" on the one you recommend.' },
        details: { type: 'array', items: text, description: 'For each option, in the same order: what happens if the user picks it, with its cost or risk.' },
        answer: { ...text, description: 'What the user decided' },
        result: { ...text, description: 'The full result the user reads on the card: what you did or found, how you checked it, what is left. Markdown, complete on its own, not a one-line summary.' },
      },
      required: ['id'],
    },
  },
]

const string = (value, name) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required`)
  return value.trim()
}

function callTool(name, args) {
  if (name === 'open_web_tab') {
    const url = string(args.url, 'url')
    if (!/^https?:\/\//i.test(url)) throw new Error('url must start with http:// or https://')
    // Miller Code가 이 폴더를 지켜보다가 이 터미널을 보여 주는 창에 웹 탭을 연다(core.js watchBoards).
    const file = path.join(dir, `web-open-${terminal}-${Date.now()}.webopen`)
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ terminal, url, mobile: args.mobile === true }), { mode: 0o600 })
    fs.renameSync(`${file}.tmp`, file)
    return `Asked Miller Code to open ${url} in a web tab${args.mobile ? ' (phone-sized)' : ''}. If no tab appears, the user is not viewing this terminal in Miller Code: give them the address instead.`
  }
  const session = fs.readFileSync(terminalFile(dir, terminal), 'utf8')
  if (name === 'create_card') {
    const card = { status: 'waiting', title: string(args.title, 'title'), body: string(args.description, 'description') }
    const { id } = changeCards(dir, session, (cards) => addCard(cards, card))
    return `Created ${id} (waiting). Set it to "working" when you start.`
  }
  if (name !== 'update_card') throw new Error(`Unknown tool: ${name}`)
  return changeCards(dir, session, (cards) => {
    const card = cards.find((c) => c.id === String(args.id).replace(/^#?(?=\d)/, 'c')) // 사용자에게는 c3이 #3으로 보인다
    if (!card) throw new Error(`No card ${args.id}. Cards: ${cards.map((c) => `${c.id} ${c.title}`).join(', ') || 'none'}`)
    if (args.status && !Object.hasOwn(STATUSES, args.status)) throw new Error(`Unknown status: ${args.status}`)
    if (args.status === 'needs_decision') {
      card.question = string(args.question, 'question')
      card.options = (args.options ?? []).map(String)
      card.context = string(args.context, 'context')
      card.details = (args.details ?? []).map(String)
      delete card.answer
      delete card.questions // 선택창으로 물었던 이전 질문
      delete card.permission // 승인창으로 물었던 이전 질문
    }
    if (args.status && args.status !== 'needs_decision') delete card.permission
    if (args.status === 'done') card.result = string(args.result, 'result')
    if (args.title) card.title = string(args.title, 'title')
    if (args.plan) card.plan = string(args.plan, 'plan')
    // 작업 중인 카드는 무엇을 하는지 보여야 한다. 계획 없이 작업 중으로 옮기지 못한다.
    if (args.status === 'working' && !card.plan) throw new Error('plan is required when a card is working: say in a few short lines what you will do')
    if (args.answer) card.answer = String(args.answer)
    if (args.status) {
      const changed = card.status !== args.status
      if (changed) toTop(cards, card)
      card.status = args.status
      if (args.status === 'done') card.replying = true // 턴이 끝나면 훅이 최종 응답을 결과로 적는다
      else delete card.replying
      delete card.parked
      // 새로 끝낸 결과는 다시 읽어야 한다. 이미 끝난 카드를 같은 '완료'로 다시 적을 때(결과 다듬기)는 읽음을 그대로 둔다.
      // 지우면 사용자가 읽은 뒤 Claude가 결과를 한 번 더 적을 때 '완료 1'이 다시 붙는다.
      if (changed) delete card.read
    }
    return `${card.id} is ${card.status}.`
  })
}

function respond({ method, params }) {
  if (method === 'initialize') {
    return { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'miller-code-board', version: '0.1.0' } }
  }
  if (method === 'ping') return {}
  if (method === 'tools/list') return { tools: TOOLS }
  if (method === 'tools/call') {
    try {
      return { content: [{ type: 'text', text: callTool(params.name, params.arguments ?? {}) }] }
    } catch (err) {
      return { content: [{ type: 'text', text: err.message }], isError: true }
    }
  }
  return null
}

readline.createInterface({ input: process.stdin }).on('line', (row) => {
  if (!row.trim()) return
  const request = JSON.parse(row)
  if (request.id === undefined) return // 알림에는 답하지 않는다
  const result = respond(request)
  const reply = result ? { result } : { error: { code: -32601, message: `Unknown method: ${request.method}` } }
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, ...reply })}\n`)
})
