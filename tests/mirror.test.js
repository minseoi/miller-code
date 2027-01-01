const test = require('node:test')
const assert = require('node:assert')
const { execFileSync } = require('node:child_process')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const sync = require('../src/sync')
const { createMirrors } = require('../src/mirror')

// 호스트(hosting.js의 sync: 요청)와 연결(hosts.js의 Connection)을 흉내 낸다.
function fakeHost(manifestHook = sync.manifest) {
  const conn = new EventEmitter()
  conn.status = 'connected'
  conn.error = ''
  const client = {}
  const watchers = sync.createWatchers({ onChange: (dir) => conn.emit('event', { event: 'sync', space: dir }) })
  const methods = {
    'sync:manifest': (dir) => manifestHook(dir),
    'sync:read': (dir, file) => sync.read(dir, file),
    'sync:watch': (dir) => watchers.add(dir, client),
    'sync:unwatch': (dir) => watchers.remove(dir, client),
  }
  conn.call = async (method, ...params) => methods[method](...params)
  conn.send = (method, ...params) => { conn.call(method, ...params).catch(() => {}) }
  conn.callWithin = (_timeout, method, ...params) => conn.call(method, ...params)
  return { hosts: { connection: () => conn }, conn, close: () => watchers.close() }
}

const until = async (check, ms = 3000) => {
  for (const start = Date.now(); Date.now() - start < ms; await new Promise((r) => setTimeout(r, 30))) if (await check()) return
  assert.fail('기다린 상태가 되지 않았다')
}

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miller-mirror-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const remote = path.join(root, 'server', 'app')
  fs.mkdirSync(path.join(remote, 'src'), { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: remote })
  fs.writeFileSync(path.join(remote, '.gitignore'), 'node_modules\nbuild\n')
  fs.writeFileSync(path.join(remote, 'src', 'main.js'), 'console.log(1)\n')
  fs.writeFileSync(path.join(remote, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 })
  fs.mkdirSync(path.join(remote, 'node_modules', 'pkg'), { recursive: true })
  fs.writeFileSync(path.join(remote, 'node_modules', 'pkg', 'index.js'), 'server only')
  fs.symlinkSync('src/main.js', path.join(remote, 'link.js'))
  return { root, remote, key: `miller://server${remote}`, data: path.join(root, 'data'), home: path.join(root, 'Miller') }
}

test('호스트의 파일을 받아 두고, 무시하는 파일은 옮기지 않는다', async (t) => {
  const { remote, key, data, home } = setup(t)
  const host = fakeHost()
  t.after(host.close)
  const statuses = []
  const mirrors = createMirrors(host.hosts, { dataDir: data, root: home, send: (_c, _k, s) => statuses.push(s) })
  const dir = mirrors.enable(key, 'server')
  assert.equal(dir, path.join(home, 'server', 'app'))
  await until(() => mirrors.list()[key]?.state === 'synced')
  // 맞추는 동안 받을 파일 수와 크기를 알리고, 다 받으면 진행률은 지운다.
  const progress = statuses.filter((s) => s?.progress).map((s) => s.progress)
  assert.deepStrictEqual([...new Set(progress.map((p) => p.phase))], ['list', 'check', 'fetch'], '목록 받기 → 견주기 → 받기 차례로 알린다')
  const check = progress.find((p) => p.phase === 'check')
  assert.ok(check.totalFiles >= 4, '견주는 동안은 전체 파일 수로 센다')
  const fetch = progress.find((p) => p.phase === 'fetch')
  assert.equal(fetch.files, 0)
  assert.ok(fetch.totalFiles >= 4 && fetch.totalBytes > 0)
  assert.equal(mirrors.list()[key].progress, undefined)

  assert.equal(fs.readFileSync(path.join(dir, 'src', 'main.js'), 'utf8'), 'console.log(1)\n')
  assert.ok(fs.statSync(path.join(dir, 'run.sh')).mode & 0o100, '실행 권한을 맞춘다')
  assert.equal(fs.readlinkSync(path.join(dir, 'link.js')), 'src/main.js')
  assert.ok(!fs.existsSync(path.join(dir, 'node_modules')), '.gitignore에 든 것은 받지 않는다')
  assert.equal(Math.trunc(fs.statSync(path.join(dir, 'src', 'main.js')).mtimeMs), Math.trunc(fs.statSync(path.join(remote, 'src', 'main.js')).mtimeMs))
  // 다시 맞춰도 바뀐 게 없으면 아무것도 받지 않는다.
  statuses.length = 0
  mirrors.sync(key)
  await until(() => statuses.some((s) => s?.state === 'synced'))
  assert.equal(mirrors.list()[key].changed, 0)

  // 이 컴퓨터에서 만든 node_modules는 그대로 둔다.
  fs.mkdirSync(path.join(dir, 'node_modules'))
  fs.writeFileSync(path.join(dir, 'node_modules', 'mine'), 'mac')

  // 호스트에서 고치고, 만들고, 지우면 따라간다.
  fs.writeFileSync(path.join(remote, 'src', 'main.js'), 'console.log(2)\n')
  fs.mkdirSync(path.join(remote, 'src', 'ui'))
  fs.writeFileSync(path.join(remote, 'src', 'ui', 'App.tsx'), 'new')
  fs.rmSync(path.join(remote, 'run.sh'))
  await until(() => fs.existsSync(path.join(dir, 'src', 'ui', 'App.tsx'))
    && fs.readFileSync(path.join(dir, 'src', 'main.js'), 'utf8') === 'console.log(2)\n'
    && !fs.existsSync(path.join(dir, 'run.sh')))
  assert.equal(fs.readFileSync(path.join(dir, 'node_modules', 'mine'), 'utf8'), 'mac')

  // 새로 만든 폴더 안의 변경도 감시한다.
  fs.writeFileSync(path.join(remote, 'src', 'ui', 'App.tsx'), 'newer')
  await until(() => fs.readFileSync(path.join(dir, 'src', 'ui', 'App.tsx'), 'utf8') === 'newer')

  // 복사본에서 고친 파일은 다시 맞출 때 호스트의 것으로 돌아간다.
  fs.writeFileSync(path.join(dir, 'src', 'main.js'), 'local edit')
  mirrors.sync(key)
  await until(() => fs.readFileSync(path.join(dir, 'src', 'main.js'), 'utf8') === 'console.log(2)\n')

  // 지운 파일의 빈 폴더도 지운다.
  fs.rmSync(path.join(remote, 'src', 'ui'), { recursive: true })
  await until(() => !fs.existsSync(path.join(dir, 'src', 'ui')))

  // 멈추면 받아 둔 파일은 남기고, 설정에서 빠진다.
  mirrors.disable(key)
  assert.equal(mirrors.list()[key], undefined)
  assert.ok(fs.existsSync(path.join(dir, 'src', 'main.js')))
  assert.ok(statuses.some((s) => s?.state === 'syncing'))

  // 꺼 둔 사이 바뀐 것은 다시 켜면 같은 폴더에서 이어 맞춘다(이 컴퓨터의 node_modules도 그대로).
  fs.writeFileSync(path.join(remote, 'src', 'main.js'), 'console.log(3)\n')
  assert.equal(mirrors.enable(key, 'server'), dir)
  await until(() => fs.readFileSync(path.join(dir, 'src', 'main.js'), 'utf8') === 'console.log(3)\n')
  assert.equal(fs.readFileSync(path.join(dir, 'node_modules', 'mine'), 'utf8'), 'mac')
  assert.ok(!fs.existsSync(path.join(home, 'server', 'app-2')))
})

test('켜 두었던 복사본은 다시 켜면 이어 맞추고, 다른 것이 든 폴더는 피한다', async (t) => {
  const { remote, key, data, home } = setup(t)
  fs.mkdirSync(path.join(home, 'server', 'app'), { recursive: true })
  fs.writeFileSync(path.join(home, 'server', 'app', 'someone-else'), 'x')
  const host = fakeHost()
  t.after(host.close)
  const first = createMirrors(host.hosts, { dataDir: data, root: home })
  const dir = first.enable(key, 'server')
  assert.equal(dir, path.join(home, 'server', 'app-2'))
  await until(() => first.list()[key]?.state === 'synced')
  first.disable = undefined // 끄지 않고 앱을 끈 것처럼

  fs.writeFileSync(path.join(remote, 'later.txt'), 'while off')
  const again = createMirrors(host.hosts, { dataDir: data, root: home })
  again.init()
  await until(() => fs.existsSync(path.join(dir, 'later.txt')))
})

test('복사본 폴더 밖을 가리키는 목록은 받지 않는다', async (t) => {
  const { key, data, home } = setup(t)
  const host = fakeHost(async () => [{ path: '../../escape.txt', size: 1, mtime: 0, mode: 0o644 }])
  t.after(host.close)
  const mirrors = createMirrors(host.hosts, { dataDir: data, root: home })
  mirrors.enable(key, 'server')
  await until(() => mirrors.list()[key]?.state === 'error')
  assert.match(mirrors.list()[key].error, /밖/)
  assert.ok(!fs.existsSync(path.join(home, 'escape.txt')))
})

test('호스트는 작업 공간 밖의 파일을 읽어 주지 않는다', async (t) => {
  const { remote, root } = setup(t)
  fs.writeFileSync(path.join(root, 'server', 'secret'), 'x')
  await assert.rejects(sync.read(remote, '../secret'), /밖/)
  await assert.rejects(sync.read(remote, '/etc/passwd'), /밖/)
  const listed = (await sync.manifest(remote)).map((e) => e.path).sort()
  assert.deepEqual(listed, ['.gitignore', 'link.js', 'run.sh', 'src/main.js'])
})

test('맞추다 실패해도 그사이 온 변경 알림은 버리지 않고 다시 맞춘다', async (t) => {
  const { remote, key, data, home } = setup(t)
  let release
  let first = true
  const host = fakeHost(async (dir) => {
    if (!first) return sync.manifest(dir)
    first = false
    await new Promise((resolve) => { release = resolve })
    throw new Error('호스트가 응답하지 않습니다') // 답이 없어 시한이 지난 요청
  })
  t.after(host.close)
  const mirrors = createMirrors(host.hosts, { dataDir: data, root: home, send: () => {} })
  const dir = mirrors.enable(key, 'server')
  await until(() => release)
  host.conn.emit('event', { event: 'sync', space: remote }) // 멈춰 있는 동안 호스트가 바뀌었다고 알린다
  await new Promise((r) => setTimeout(r, 200))
  release()
  await until(() => mirrors.list()[key]?.state === 'synced')
  assert.equal(fs.readFileSync(path.join(dir, 'src', 'main.js'), 'utf8'), 'console.log(1)\n')
})
