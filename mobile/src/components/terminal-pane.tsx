// 앱(iOS/Android)용 자리. 터미널은 지금 웹에서만 보인다(terminal-pane.web.tsx).
// ponytail: 앱으로 빌드할 때 Expo DOM 컴포넌트('use dom')로 웹 버전을 감싸 붙일 것.
import { useEffect } from 'react'
import { Text } from 'react-native'
import { useColors } from '../theme'

export type TerminalTarget = { host: string; space: string; session?: string; terminal?: number; active?: boolean; onReady?: () => void }

export function TerminalPane({ onReady }: TerminalTarget) {
  const color = useColors()
  useEffect(() => { onReady?.() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <Text style={{ padding: 24, textAlign: 'center', color: color.muted }}>앱에서는 아직 터미널을 볼 수 없습니다.</Text>
}
