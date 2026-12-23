const test = require('node:test')
const assert = require('node:assert')
const { createSizes } = require('../src/screens')
const { sameTailnet, peerUid, WEB_APPS } = require('../src/remote')

test('터미널 크기는 마지막으로 입력한 기기를 따르고, 되찾으면 그 기기의 크기로 돌아간다', () => {
  const applied = []
  let size = { cols: 80, rows: 24 }
  const sizes = createSizes({ current: () => size, apply: (id, cols, rows) => { size = { cols, rows }; applied.push([id, cols, rows]) } })

  sizes.resize(1, 120, 40, 'pc') // 처음 크기를 알린 기기가 맡는다
  sizes.resize(1, 50, 20, 'phone') // 맡지 않은 기기의 크기는 기억만 한다
  assert.deepStrictEqual(applied, [[1, 120, 40]])
  sizes.input(1, 'phone') // 입력하면 그 기기의 크기로
  sizes.input(1, 'phone') // 이미 맡았으면 그대로
  assert.deepStrictEqual(applied, [[1, 120, 40], [1, 50, 20]])
  sizes.resize(1, 130, 45, 'pc') // 창 크기를 바꿔도 맡지 않았으니 기억만
  assert.equal(applied.length, 2)
  sizes.claim(1, 'pc') // '내 화면 크기로 복원'
  assert.deepStrictEqual(applied.at(-1), [1, 130, 45])
  sizes.resize(1, 0, 20, 'pc') // 잘못된 크기는 버린다
  assert.equal(applied.length, 3)

  sizes.input(1, 'phone')
  sizes.forgetClient('phone') // 끊긴 기기가 맡던 터미널은 다음에 알리는 기기가 맡는다
  assert.equal(sizes.owner(1), undefined)
  sizes.resize(1, 100, 30, 'pc')
  assert.deepStrictEqual(applied.at(-1), [1, 100, 30])
})

test('같은 tailnet의 https 주소에서 연 페이지만 받는다', () => {
  const host = 'server.tail1234.ts.net'
  assert.ok(sameTailnet('https://server.tail1234.ts.net', host))
  assert.ok(sameTailnet('https://phone.tail1234.ts.net', host))
  assert.ok(!sameTailnet('http://phone.tail1234.ts.net', host))
  assert.ok(sameTailnet('https://server.tail1234.ts.net:8443', host)) // 443을 다른 서비스가 쓰면 serve를 다른 포트에 연다
  assert.ok(!sameTailnet('http://server.tail1234.ts.net:8443', host))
  assert.ok(!sameTailnet('https://evil.com', host))
  assert.ok(!sameTailnet('https://a.b.tail1234.ts.net', host))
  assert.ok(!sameTailnet('https://phone.tail9999.ts.net', host))
  assert.ok(!sameTailnet('garbage', host))
  assert.deepStrictEqual(WEB_APPS, ['https://minseoi.github.io']) // GitHub Pages 웹앱은 startRemote에서 따로 받는다
})

test('127.0.0.1 연결을 연 프로세스의 uid를 /proc/net/tcp에서 찾는다', () => {
  const tcp = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:1A7C 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 1 1',
    '   1: 0100007F:1A7C 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1000        0 2 1',
    '   2: 0100007F:C350 0100007F:1A7C 01 00000000:00000000 00:00000000 00000000  1001        0 3 1',
  ].join('\n')
  assert.strictEqual(peerUid({ localPort: 6780, remotePort: 50000 }, [tcp, '']), 1001) // 상대(50000번)가 연 소켓의 uid
  assert.strictEqual(peerUid({ localPort: 6780, remotePort: 50001 }, [tcp, '']), null)
  assert.strictEqual(peerUid({ localPort: 6780, remotePort: 50000 }, null), undefined) // Linux가 아니면 모른다
})
