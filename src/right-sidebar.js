// 오른쪽 사이드바: 파일과 Git 탭

function showRight(open) {
  $('right').hidden = !open
  $('toggle-right').setAttribute('aria-expanded', open)
  localStorage.setItem('rightOpen', open ? '1' : '')
  refreshFiles()
  refreshGit()
}

function showRightTab(name) {
  for (const tab of ['files', 'git']) {
    $(tab).hidden = tab !== name
    $(`${tab}-tab`).setAttribute('aria-selected', tab === name)
  }
  localStorage.setItem('rightTab', name)
  refreshFiles()
  refreshGit()
}

$('toggle-right').onclick = () => showRight($('right').hidden)
$('files-tab').onclick = () => showRightTab('files')
$('git-tab').onclick = () => showRightTab('git')
makeResizable($('right-resizer'), $('right'), 'rightWidth', (x) => innerWidth - x)
showRightTab(localStorage.getItem('rightTab') === 'git' ? 'git' : 'files')
showRight(localStorage.getItem('rightOpen') === '1')
