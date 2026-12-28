const test = require('node:test')
const assert = require('node:assert')
const { sendPermission } = require('../src/answer')

// 승인창 화면을 흉내 낸다. 누른 키를 모은다.
const screen = (rows) => {
  const keys = []
  return { keys, lines: () => rows, press: async (k) => { keys.push(k) } }
}
const dialog = ['Bash command', '  rm -rf build', 'Do you want to proceed?', '❯ 1. Yes', "  2. Yes, and don't ask again for rm commands", '  3. No, and tell Claude what to do differently (esc)']

test('도구 승인창에 카드의 답을 번호로 눌러 넣는다', async () => {
  let s = screen(dialog)
  await sendPermission(s, '허용', '')
  assert.deepStrictEqual(s.keys, ['1'])
  s = screen(dialog)
  await sendPermission(s, '허용하고 다시 묻지 않기', '')
  assert.deepStrictEqual(s.keys, ['2'])
  s = screen(dialog)
  await sendPermission(s, '거부', '')
  assert.deepStrictEqual(s.keys, ['\x1b'])
  s = screen(dialog)
  await sendPermission(s, '', '대신 build만 지워')
  assert.deepStrictEqual(s.keys, ['\x1b', '\x1b[200~대신 build만 지워\x1b[201~', '\r'])
  // 승인창이 없으면 아무것도 누르지 않고 알린다
  s = screen(['> ', '  ? for shortcuts'])
  await assert.rejects(sendPermission(s, '허용', ''), /승인창이 보이지 않습니다/)
  assert.deepStrictEqual(s.keys, [])
  // 다시 묻지 않기가 없는 승인창
  s = screen(['Do you want to make this edit?', '❯ 1. Yes', '  2. No (esc)'])
  await assert.rejects(sendPermission(s, '허용하고 다시 묻지 않기', ''), /다시 묻지 않기가 없습니다/)
})
