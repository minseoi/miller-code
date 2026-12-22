// 오른쪽 사이드바: 파일, 변경, 그래프 탭

const RIGHT_TABS = ['files', 'git', 'graph']

function showRight(open) {
  $('right').hidden = !open
  $('toggle-right').setAttribute('aria-expanded', open)
  localStorage.setItem('rightOpen', open ? '1' : '')
  refreshFiles()
  refreshGit()
}

// remember가 false면 저장소가 아니어서 잠시 파일 탭으로 돌린 것이라 고른 탭을 바꿔 적지 않는다
function showRightTab(name, remember = true) {
  for (const tab of RIGHT_TABS) {
    $(tab).hidden = tab !== name
    $(`${tab}-tab`).setAttribute('aria-selected', tab === name)
  }
  if (remember) localStorage.setItem('rightTab', name)
  refreshFiles()
  refreshGit()
}

$('toggle-right').onclick = () => showRight($('right').hidden)
for (const tab of RIGHT_TABS) $(`${tab}-tab`).onclick = () => showRightTab(tab)
makeResizable($('right-resizer'), $('right'), 'rightWidth', (x) => innerWidth - x)
showRightTab(RIGHT_TABS.includes(localStorage.getItem('rightTab')) ? localStorage.getItem('rightTab') : 'files')
showRight(localStorage.getItem('rightOpen') === '1')
