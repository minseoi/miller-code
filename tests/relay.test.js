// 릴레이 끝에서 끝까지: 릴레이 서버를 띄우고, 호스트가 붙고, 기기가 연결 코드로 등록한 뒤 암호화 채널로 주고받는다.
const test = require('node:test')
const assert = require('node:assert')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRelayHost } = require('../src/relay-host')
const { createHosts } = require('../src/hosts')

const SECRET = 'test-secret-0123456789'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (check, timeout = 5000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(50)) if (await check()) return
  throw new Error('시간 초과')
}

test('기기가 연결 코드로 릴레이 너머 호스트에 등록하고, 끊으면 다시 붙지 못한다', async (t) => {
  const port = 20000 + Math.floor(Math.random() * 20000)
  const relay = spawn(process.execPath, [path.join(__dirname, '../relay/server.js')], { env: { ...process.env, PORT: String(port), MILLER_RELAY_SECRET: SECRET }, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => relay.kill())
  await new Promise((resolve) => relay.stdout.on('data', (d) => { if (String(d).includes('기다립니다')) resolve() }))
  const url = `http://127.0.0.1:${port}`
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-relay-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))

  // 호스트: 받은 요청을 그대로 돌려주는 원격 서버 자리
  const host = createRelayHost({
    dataDir: path.join(temp, 'host'),
    serve: (channel) => {
      channel.onmessage = (text) => {
        const { id, method, params } = JSON.parse(text)
        channel.send(JSON.stringify({ id, result: method === 'hello' ? { protocol: 2, name: 'test-host' } : { method, params } }))
      }
    },
  })
  t.after(() => host.close())
  // 비밀값이 틀리면 붙지 못한다
  host.configure({ url, secret: 'wrong-secret-000000' })
  await until(() => host.status().status === 'disconnected')
  assert.match(host.status().error, /비밀값/)
  host.configure({ url, secret: SECRET })
  await until(() => host.status().status === 'connected')

  const hosts = createHosts(() => {}, { dataDir: path.join(temp, 'device') })
  t.after(() => hosts.close())
  const { code } = host.createCode()
  const { host: key, name } = await hosts.pair(code, 'phone')
  assert.strictEqual(name, os.hostname())
  await assert.rejects(hosts.pair(code, 'thief'), /이미 쓰였거나/) // 연결 코드는 한 번만

  const conn = hosts.connection(key)
  await conn.ready()
  assert.strictEqual(conn.via, 'relay')
  assert.deepStrictEqual(await conn.call('spaces', 'x'), { method: 'spaces', params: ['x'] })
  assert.deepStrictEqual(host.devices().map((d) => [d.name, d.online]), [['phone', true]])

  host.revoke(host.devices()[0].id)
  await until(() => conn.status === 'disconnected')
  await sleep(1500)
  assert.strictEqual(conn.status, 'disconnected')
  assert.match(conn.error, /해제/)
})
