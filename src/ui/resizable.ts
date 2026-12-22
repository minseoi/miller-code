// 사이드바 너비를 끌거나 화살표 키로 바꾸고 기억한다. 최소·최대 너비는 CSS의 clamp가 정한다.
export function makeResizable(handle: HTMLElement, panel: HTMLElement, key: string, widthAt: (x: number) => number) {
  const resize = (width: number) => {
    panel.style.setProperty('--width', `${width}px`)
    localStorage.setItem(key, String(panel.offsetWidth))
  }
  if (localStorage.getItem(key)) panel.style.setProperty('--width', `${localStorage.getItem(key)}px`)
  handle.onmousedown = (e) => e.preventDefault() // 넓히는 동안 커서 밑으로 온 카드가 대신 끌리지 않게 한다
  handle.onpointerdown = (e) => { if (e.button === 0) handle.setPointerCapture(e.pointerId) }
  handle.onpointermove = (e) => { if (handle.hasPointerCapture(e.pointerId)) resize(widthAt(e.clientX)) }
  handle.onkeydown = (e) => {
    const step = ({ ArrowLeft: -20, ArrowRight: 20 } as Record<string, number>)[e.key]
    if (step) resize(panel.offsetWidth + widthAt(step) - widthAt(0)) // 오른쪽 패널은 왼쪽으로 갈수록 넓어진다
  }
}
