// Miller Code 데스크톱 앱의 원격 서버(src/remote.js)와 주고받는다.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Platform } from 'react-native'

export type Status = 'needs_decision' | 'waiting' | 'working' | 'done'
export type Question = { question: string; options: string[]; multi?: boolean }
export type Card = {
  id: string
  status: Status
  title: string
  body?: string
  steps?: { text: string; done: boolean }[]
  question?: string
  questions?: Question[]
  options?: string[]
  answer?: string
  result?: string
  read?: boolean
}
export type Session = { id: string; title: string; updatedAt: number; decisions: number; unread: number; epic: string | null }
export type Space = { path: string; name: string; decisions: number; unread: number; current: boolean }
export type Epic = { id: string; title: string; closed?: boolean }
export type State = { folder: string | null; sessions: Session[]; epics: Epic[] }

export const STATUSES: [Status, string][] = [['needs_decision', '결정 필요'], ['waiting', '대기'], ['working', '작업 중'], ['done', '완료']]
export const cardNumber = (card: Card) => `#${card.id.slice(1)}`

// 웹은 이 웹앱을 내려준 서버에 붙는다. 앱으로 빌드하면 EXPO_PUBLIC_MILLER_URL(https://<맥>.ts.net)을 쓴다.
// ponytail: 앱의 서버 주소는 빌드할 때 정한다. 여러 맥에 붙게 되면 설정 화면에서 받을 것.
const serverUrl = () => (Platform.OS === 'web' ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws` : `${process.env.EXPO_PUBLIC_MILLER_URL?.replace(/^http/, 'ws')}/ws`)

let socket: WebSocket | null = null
let connected = false
let nextId = 1
let retry = 0
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
const listeners = new Set<() => void>() // 연결 상태가 바뀌거나 서버가 바뀌었다고 알릴 때
export type TerminalEvent = { event: 'output' | 'resize' | 'exit'; terminal: number; data?: string; cols?: number; rows?: number }
const terminalListeners = new Set<(e: TerminalEvent) => void>()
export const onTerminalEvent = (fn: (e: TerminalEvent) => void) => {
  terminalListeners.add(fn)
  return () => { terminalListeners.delete(fn) }
}

const notify = () => { for (const fn of listeners) fn() }

function connect() {
  socket = new WebSocket(serverUrl())
  socket.onopen = () => { connected = true; retry = 0; notify() }
  socket.onmessage = (e) => {
    const message = JSON.parse(String(e.data))
    if (message.event === 'changed') return notify()
    if (message.event) { for (const fn of terminalListeners) fn(message); return }
    const call = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) call?.reject(new Error(message.error))
    else call?.resolve(message.result)
  }
  socket.onclose = () => {
    connected = false
    for (const call of pending.values()) call.reject(new Error('연결이 끊겼습니다'))
    pending.clear()
    notify()
    setTimeout(connect, Math.min(1000 * 2 ** retry++, 15000))
  }
}

export function call<T>(method: string, ...params: unknown[]): Promise<T> {
  if (!socket) connect()
  if (!connected) return Promise.reject(new Error('Miller Code에 연결되어 있지 않습니다'))
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    socket!.send(JSON.stringify({ id, method, params }))
  })
}

const subscribe = (fn: () => void) => {
  if (!socket) connect()
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export const useConnected = () => useSyncExternalStore(subscribe, () => connected)

// 연결될 때, 서버가 바뀌었다고 알릴 때, 그리고 5초마다 다시 읽는다.
export function useRemote<T>(method: string, ...params: string[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const key = JSON.stringify([method, params])
  const load = useCallback(() => {
    if (!connected) return
    call<T>(method, ...params).then((value) => { setData(value); setError('') }, (err: Error) => setError(err.message))
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load()
    const off = subscribe(load)
    const timer = setInterval(load, 5000)
    return () => { off(); clearInterval(timer) }
  }, [load])
  return { data, error, reload: load }
}
