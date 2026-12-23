// 셸 터미널 하나를 크게 본다.
import { Stack, useLocalSearchParams } from 'expo-router'
import { TerminalPane } from '../components/terminal-pane'

export default function TerminalScreen() {
  const { host, space, terminal, title } = useLocalSearchParams<{ host: string; space: string; terminal: string; title?: string }>()
  return (
    <>
      <Stack.Screen options={{ title: title ?? '터미널' }} />
      <TerminalPane host={host} space={space} terminal={Number(terminal)} />
    </>
  )
}
