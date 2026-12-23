// Miller Code 호스트(데스크톱 앱이나 헤드리스 서버, src/hosting.js)와 주고받는다. 여러 호스트에 동시에 붙는다.
// 호스트는 https 주소(https://<컴퓨터>.ts.net)로 가리킨다. 각 호스트는 공유한 작업 공간만 보여 준다.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'
import type { Epic, Session } from '../../shared/board'

export { STATUSES, cardMatches, cardNumber, cardQuestions } from '../../shared/board'
export type { Card, Epic, Question, Session, Status } from '../../shared/board'
export type { ChangedFile, Commit, Entry, GitFile, GitState } from '../../shared/git'
export type Space = { path: string; name: string; decisions: number; unread: number }
export type State = { folder: string | null; sessions: Session[]; epics: Epic[]; tabs: Record<string, { session: string; title: string }> }
export type LiveTerminal = { attach: number; kind: string }
export type Snapshot = { terminal: number; data: string; cols: number; rows: number; seq: number }
export type TerminalEvent = { event: 'output' | 'resize' | 'exit' | 'created'; terminal: number; data?: string; seq?: number; cols?: number; rows?: number }

const PROTOCOL = 2

// 'server.tail1234.ts.net', 'https://server…/', 'http://127.0.0.1:6780' 모두 받아 주소로 맞춘다.
export function hostUrl(address: string) {
  const text = address.trim().replace(/\/+$/, '')
  if (!text) throw new Error('주소를 입력하세요')
  const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('https 주소여야 합니다')
  return url.origin
}
export const hostLabel = (url: string) => new URL(url).hostname.split('.')[0]

// ── 연결 ──

class Connection {
  socket: WebSocket | null = null
  connected = false
  name = ''
  error = ''
  private nextId = 1
  private retry = 0
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  readonly listeners = new Set<() => void>() // 연결 상태가 바뀌거나 호스트가 바뀌었다고 알릴 때
  readonly terminalListeners = new Set<(e: TerminalEvent) => void>()

  constructor(readonly url: string) {}

  private notify() { for (const fn of this.listeners) fn() }

  connect() {
    clearTimeout(this.retryTimer)
    if (this.closed) return
    const own = new WebSocket(`${this.url.replace(/^http/, 'ws')}/ws`)
    this.socket = own
    own.onopen = () => {
      this.send<{ protocol: number; name: string }>('hello').then((hello) => {
        if (hello.protocol !== PROTOCOL) throw new Error('이 컴퓨터의 Miller Code와 버전이 맞지 않습니다. 둘 다 최신으로 업데이트하세요.')
        this.name = hello.name
        this.connected = true
        this.retry = 0
        this.error = ''
        this.notify()
      }).catch((err: Error) => { this.error = err.message; this.notify(); own.close() })
    }
    own.onmessage = (e) => {
      const message = JSON.parse(String(e.data))
      if (message.event === 'changed') return this.notify()
      if (message.event) { for (const fn of this.terminalListeners) fn(message); return }
      const call = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) call?.reject(new Error(message.error))
      else call?.resolve(message.result)
    }
    own.onclose = () => this.dropped(own, Math.min(500 * 2 ** this.retry++, 8000))
  }

  // 끊긴 소켓을 정리하고 delay 뒤에 다시 붙는다. 이미 새 소켓으로 바꿨다면 옛 소켓의 알림은 무시한다.
  dropped(old: WebSocket, delay: number) {
    if (old !== this.socket) return
    if (this.connected) this.error = ''
    this.connected = false
    for (const call of this.pending.values()) call.reject(new Error('연결이 끊겼습니다'))
    this.pending.clear()
    this.notify()
    this.retryTimer = setTimeout(() => this.connect(), delay)
  }

  private send<T>(method: string, ...params: unknown[]): Promise<T> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.socket!.send(JSON.stringify({ id, method, params }))
    })
  }

  call<T>(method: string, ...params: unknown[]): Promise<T> {
    if (!this.socket) this.connect()
    if (!this.connected) return Promise.reject(new Error(this.error || `${hostLabel(this.url)}에 연결되어 있지 않습니다`))
    return this.send(method, ...params)
  }

  // 앱으로 돌아오면 바로 확인한다. 휴대폰은 백그라운드에서 연결이 끊겨도 열린 것처럼 남아 있곤 해서, 응답이 없으면 끊고 다시 붙는다.
  wake() {
    if (!this.socket) return
    if (!this.connected) { this.retry = 0; if (this.socket.readyState !== WebSocket.CONNECTING) this.connect(); return }
    const current = this.socket
    const timer = setTimeout(() => { this.dropped(current, 0); current.close() }, 2000) // 죽은 연결은 close 알림도 늦으니 기다리지 않는다
    this.send('ping').then(() => clearTimeout(timer), () => {})
  }

  close() {
    this.closed = true
    clearTimeout(this.retryTimer)
    this.socket?.close()
  }
}

const connections = new Map<string, Connection>()
export function connection(url: string) {
  let conn = connections.get(url)
  if (!conn) {
    conn = new Connection(url)
    connections.set(url, conn)
    conn.connect()
  }
  return conn
}

AppState.addEventListener('change', (state) => {
  if (state === 'active') for (const conn of connections.values()) conn.wake()
})

export const call = <T>(host: string, method: string, ...params: unknown[]) => connection(host).call<T>(method, ...params)

export const onTerminalEvent = (host: string, fn: (e: TerminalEvent) => void) => {
  const listeners = connection(host).terminalListeners
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

const subscribe = (host: string, fn: () => void) => {
  const listeners = connection(host).listeners
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export function useConnection(host: string) {
  const conn = connection(host)
  const sub = useCallback((fn: () => void) => subscribe(host, fn), [host])
  const connected = useSyncExternalStore(sub, () => conn.connected)
  const error = useSyncExternalStore(sub, () => conn.error)
  const name = useSyncExternalStore(sub, () => conn.name)
  return { connected, error, name }
}
export const useConnected = (host: string) => useConnection(host).connected

// 연결될 때, 호스트가 바뀌었다고 알릴 때, 그리고 5초마다 다시 읽는다.
export function useRemote<T>(host: string, method: string, ...params: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const key = JSON.stringify([host, method, params])
  const load = useCallback(() => {
    if (!connection(host).connected) return
    call<T>(host, method, ...params).then((value) => { setData(value); setError('') }, (err: Error) => setError(err.message))
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load()
    const off = subscribe(host, load)
    const timer = setInterval(load, 5000)
    return () => { off(); clearInterval(timer) }
  }, [load, host])
  return { data, error, reload: load }
}

// ── 호스트 목록 ──
// 기기에 저장한다. 웹앱은 자기를 내려준 호스트를 늘 첫째로 둔다. 앱은 빌드할 때 준 EXPO_PUBLIC_MILLER_URL을 처음 목록으로 쓴다.

const HOSTS_KEY = 'miller-code-hosts'
const home = Platform.OS === 'web' && typeof location !== 'undefined' ? location.origin : null
let hosts: string[] = home ? [home] : []
const hostListeners = new Set<() => void>()

AsyncStorage.getItem(HOSTS_KEY).then((saved) => {
  const list: string[] = saved ? JSON.parse(saved) : process.env.EXPO_PUBLIC_MILLER_URL ? [hostUrl(process.env.EXPO_PUBLIC_MILLER_URL)] : []
  hosts = [...new Set([...(home ? [home] : []), ...list])]
  for (const fn of hostListeners) fn()
}).catch(() => {})

function setHosts(next: string[]) {
  hosts = next
  AsyncStorage.setItem(HOSTS_KEY, JSON.stringify(next.filter((h) => h !== home))).catch(() => {})
  for (const fn of hostListeners) fn()
}
export const isHome = (url: string) => url === home
export function addHost(address: string) {
  const url = hostUrl(address)
  if (!hosts.includes(url)) setHosts([...hosts, url])
  return url
}
export function removeHost(url: string) {
  if (url === home) return
  setHosts(hosts.filter((h) => h !== url))
  connections.get(url)?.close()
  connections.delete(url)
}
const subscribeHosts = (fn: () => void) => {
  hostListeners.add(fn)
  return () => { hostListeners.delete(fn) }
}
export const useHosts = () => useSyncExternalStore(subscribeHosts, () => hosts)
