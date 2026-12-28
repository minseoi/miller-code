// 데스크톱 앱(src/style.css)과 같은 색. 테마는 시스템/다크/라이트 중에 고르고 기기에 저장한다.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useMemo, useSyncExternalStore } from 'react'
import { useColorScheme } from 'react-native'

// 목록 화면은 grouped 바탕 위에 card 묶음을 얹는다(Orca 모바일 앱의 목록 짜임). sep은 줄 사이 선, fill은 버튼·입력칸 바탕.
// 풍차 주황(accent)은 면에 쓰고, 글자로 쓸 때는 accentText를 쓴다(라이트 바탕에서 주황 글자는 흐리다).
const dark = {
  bg: '#161412',
  bar: '#1d1a17',
  raised: '#262220',
  line: '#37312c',
  text: '#eee9e3',
  muted: '#a69c91',
  accent: '#eda65a',
  accentText: '#f2be82',
  onAccent: '#241503',
  done: '#7cc08a',
  doneSoft: '#1f2e22',
  doneLine: '#4e8a5d',
  card: '#262220',
  grouped: '#161412',
  sep: '#37312c',
  fill: 'rgba(255, 240, 225, 0.08)',
  accentSoft: '#3a2a18',
  error: '#f0857d',
}
const light: Colors = {
  bg: '#ffffff',
  bar: '#faf8f5',
  raised: '#f3efea',
  line: '#e4ded6',
  text: '#24201c',
  muted: '#6a6158',
  accent: '#eda65a',
  accentText: '#9a540e',
  onAccent: '#2a1803',
  done: '#2e7d4a',
  doneSoft: '#eef6f0',
  doneLine: '#8cc39e',
  card: '#ffffff',
  grouped: '#f3efea',
  sep: '#e7e1d9',
  fill: 'rgba(60, 40, 20, 0.07)',
  accentSoft: '#fdf3e7',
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
