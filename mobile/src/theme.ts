// 데스크톱 앱(src/style.css)과 같은 색. 테마는 시스템/다크/라이트 중에 고르고 기기에 저장한다.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useMemo, useSyncExternalStore } from 'react'
import { useColorScheme } from 'react-native'

const dark = {
  bg: '#16181b',
  bar: '#1e2125',
  raised: '#282c31',
  line: '#33383e',
  text: '#e3e5e8',
  muted: '#9ba2ab',
  accent: '#e2a65a',
  onAccent: '#221604',
  done: '#7cc08a',
  error: '#f0857d',
}
const light: Colors = {
  bg: '#ffffff',
  bar: '#f4f5f7',
  raised: '#e9ebee',
  line: '#d5d9de',
  text: '#1f2328',
  muted: '#626a73',
  accent: '#b36a10',
  onAccent: '#ffffff',
  done: '#2e8545',
  error: '#c4382e',
}
export type Colors = typeof dark
export type ThemeSetting = 'system' | 'dark' | 'light'
export const THEMES: [ThemeSetting, string][] = [['system', '시스템'], ['dark', '다크'], ['light', '라이트']]

let setting: ThemeSetting = 'system'
const listeners = new Set<() => void>()
AsyncStorage.getItem('theme').then((saved) => {
  if (saved === 'dark' || saved === 'light') setTheme(saved)
})

export function setTheme(value: ThemeSetting) {
  setting = value
  AsyncStorage.setItem('theme', value)
  for (const fn of listeners) fn()
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const useThemeSetting = () => useSyncExternalStore(subscribe, () => setting)

export function useColors(): Colors {
  const system = useColorScheme()
  const chosen = useThemeSetting()
  return (chosen === 'system' ? system !== 'light' : chosen === 'dark') ? dark : light
}

// 화면마다 색에 맞춘 스타일을 만든다.
export function useStyles<T>(make: (c: Colors) => T): T {
  const colors = useColors()
  return useMemo(() => make(colors), [colors]) // eslint-disable-line react-hooks/exhaustive-deps
}
