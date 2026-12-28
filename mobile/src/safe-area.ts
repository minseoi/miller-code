// 앱(iOS·Android)은 React Navigation이 안전 영역을 알아서 비운다. 웹은 safe-area.web.ts.
import type { Colors } from './theme'

export function applySafeArea(_color: Colors) {}

// 앱은 각 화면이 안전 영역을 따로 받으므로 최소 여백만 둔다.
export const bottomInset = (min: number) => min
