const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { WebSocketServer } = require('ws')
const { createHosts, PROTOCOL } = require('../src/hosts')

test('답이 없는 연결은 ping으로 알아채고 끊은 뒤 다시 붙는다', async (t) => {
  // 호스트 흉내: hello와 ping에 답한다. frozen이면 소켓을 닫지 않은 채 아무 답도 하지 않는다(죽은 릴레이).
  let frozen = false
  let connections = 0
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  server.on('connection', (socket) => {
    connections++
    socket.on('message', (data) => {
      const { id, method } = JSON.parse(String(data))
      if (frozen) return
      if (method === 'hello') socket.send(JSON.stringify({ id, result: { protocol: PROTOCOL, name: 'fake' } }))
      else if (method === 'ping') socket.send(JSON.stringify({ id, result: true }))
    })
  })
  await new Promise((resolve) => server.once('listening', resolve))
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-hosts-'))
  const hosts = createHosts(() => {}, { dataDir, heartbeat: { every: 50, idle: 0, timeout: 100, misses: 2 } })
  t.after(() => { hosts.close(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }) })

  const conn = hosts.connection(`ws://127.0.0.1:${server.address().port}`)
  await conn.ready()
  assert.equal(conn.status, 'connected')

  frozen = true
  const stuck = conn.call('sync:manifest', '/app') // 답이 오지 않을 요청
  await assert.rejects(stuck, /연결이 끊겼습니다/)
  assert.equal(conn.status, 'disconnected')
  assert.equal(conn.error, '호스트가 응답하지 않습니다')

  frozen = false
  await conn.ready(5000)
  assert.equal(connections, 2, '새 소켓으로 다시 붙는다')
  await assert.rejects(conn.callWithin(50, 'no-answer'), /호스트가 응답하지 않습니다/) // 시한이 지난 요청
  assert.equal(conn.status, 'connected', '요청 하나가 늦은 것만으로는 끊지 않는다')
})

test('호스트가 바빠 ping 답이 늦어도 다른 데이터가 오는 동안은 끊지 않는다', async (t) => {
  // 호스트 흉내: ping에는 한참 늦게 답하지만 터미널 출력 같은 알림은 계속 보낸다.
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  const timers = []
  server.on('connection', (socket) => {
    timers.push(setInterval(() => socket.send(JSON.stringify({ event: 'output', data: 'x' })), 30))
    socket.on('message', (data) => {
      const { id, method } = JSON.parse(String(data))
      if (method === 'hello') socket.send(JSON.stringify({ id, result: { protocol: PROTOCOL, name: 'busy' } }))
      else if (method === 'ping') timers.push(setTimeout(() => socket.send(JSON.stringify({ id, result: true })), 1000))
    })
  })
  await new Promise((resolve) => server.once('listening', resolve))
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-hosts-'))
  const hosts = createHosts(() => {}, { dataDir, heartbeat: { every: 50, idle: 0, timeout: 100, misses: 2 } })
  t.after(() => { timers.forEach(clearTimeout); timers.forEach(clearInterval); hosts.close(); server.close(); fs.rmSync(dataDir, { recursive: true, force: true }) })

  const conn = hosts.connection(`ws://127.0.0.1:${server.address().port}`)
  await conn.ready()
  let dropped = false
  conn.on('status', () => { if (conn.status !== 'connected') dropped = true })
  await new Promise((resolve) => setTimeout(resolve, 800))
  assert.equal(conn.status, 'connected')
  assert.equal(dropped, false)
})
