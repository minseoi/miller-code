// Miller Code 호스트(데스크톱 앱이나 헤드리스 서버, src/hosting.js)와 주고받는다. 여러 호스트에 동시에 붙는다.
// 호스트는 두 가지로 가리킨다:
//   https 주소(https://<컴퓨터>.ts.net)  Tailscale로 바로 붙는다
//   'relay:<호스트 ID>'                   연결 코드로 등록한 호스트. 내 릴레이를 거치고, 내용은 종단 간 암호화된다
//   'demo:'                              개발 서버에서만 있는 가짜 호스트(demo.ts). 릴리스 빌드에는 없다
// 각 호스트는 공유한 작업 공간만 보여 준다.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'
import nacl from 'tweetnacl'
import type { Epic, Session } from '../../shared/board'
import { type Channel, type SignKey, createE2ee } from '../../shared/e2ee'

export { STATUSES, cardMatches, cardNumber, cardQuestions } from '../../shared/board'
export type { Card, Epic, Question, Runners, Session, Status } from '../../shared/board'
export type { ChangedFile, Commit, Entry, GitFile, GitState } from '../../shared/git'
export type Space = { path: string; name: string; decisions: number; unread: number }
export type State = { folder: string | null; sessions: Session[]; epics: Epic[]; tabs: Record<string, { session: string; title: string }> }
export type LiveTerminal = { attach: number; kind: string }
export type Snapshot = { terminal: number; data: string; cols: number; rows: number; seq: number }
export type TerminalEvent = { event: 'output' | 'resize' | 'exit' | 'created'; terminal: number; data?: string; seq?: number; cols?: number; rows?: number }

const PROTOCOL = 2
const e2ee = createE2ee(nacl)
const DIRECT_GRACE = 2500 // Tailscale로 바로 닿는지 먼저 보는 시간. 넘으면 릴레이도 함께 시도한다
const REVOKED = '이 기기의 연결이 해제되었습니다. 다시 연결해 주세요.'
const CLOSE_REASONS: Record<number, string> = { 4401: REVOKED, 4404: '컴퓨터가 오프라인입니다' }

// 'server.tail1234.ts.net', 'https://server…/', 'http://127.0.0.1:6780' 모두 받아 주소로 맞춘다.
export function hostUrl(address: string) {
  const text = address.trim().replace(/\/+$/, '')
  if (!text) throw new Error('주소를 입력하세요')
  const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('https 주소여야 합니다')
  return url.origin
}
export const isRelayHost = (host: string) => host.startsWith('relay:')
// 개발 서버(__DEV__)에서만 쓰는 가짜 호스트. 릴리스 빌드에서는 목록에 넣지 않고 붙지도 않는다.
const DEMO_HOST = 'demo:'
const isDemo = (host: string) => __DEV__ && host === DEMO_HOST
export const hostLabel = (host: string) => (isDemo(host) ? '데모' : isRelayHost(host) ? paired[host]?.name || '릴레이 호스트' : new URL(host).hostname.split('.')[0])

// ── 연결 코드로 등록한 호스트 ──
// 기기 키와 릴레이 토큰을 기기에 저장한다(웹은 브라우저 저장소).
type Paired = { relay: string; hostId: string; hostKey: string; token: string; signKey: SignKey; deviceId: string; name: string; direct: string | null }
const PAIRED_KEY = 'miller-code-paired'
let paired: Record<string, Paired> = {}
const savePaired = () => AsyncStorage.setItem(PAIRED_KEY, JSON.stringify(paired)).catch(() => {})

// 웹소켓을 채널로 감싼다. 열리면 resolve하고, 열리기 전에 닫히면 그 까닭으로 reject한다.
function openSocket(url: string, first?: (socket: WebSocket, channel: ReturnType<typeof e2ee.channelOf>) => Promise<void>) {
  return new Promise<Channel>((resolve, reject) => {
    const socket = new WebSocket(url)
    const channel = e2ee.channelOf((text) => { if (socket.readyState === WebSocket.OPEN) socket.send(text) }, () => socket.close())
    let opened = false
    const timer = setTimeout(() => socket.close(), 10000)
    socket.onmessage = (e) => channel.deliver(String(e.data))
    socket.onclose = (e) => {
      clearTimeout(timer)
      if (opened) return channel.closed()
      reject(new Error(CLOSE_REASONS[e.code] ?? (e.reason || '연결하지 못했습니다')))
    }
    socket.onopen = async () => {
      try {
        if (first) await first(socket, channel)
        clearTimeout(timer)
        opened = true
        resolve(channel)
      } catch (err) {
        reject(err)
        socket.close()
      }
    }
  })
}

// 릴레이로 붙는다: 토큰으로 릴레이를 통과하고, 호스트와 암호화 인사를 한다.
async function openRelay(record: Pick<Paired, 'relay' | 'hostId' | 'hostKey' | 'token'>, hello: (transcript: Uint8Array) => object) {
  const raw = await openSocket(`${record.relay.replace(/^http/, 'ws')}/v1/connect/${record.hostId}`, (socket, channel) => new Promise<void>((resolve, reject) => {
    socket.send(JSON.stringify({ type: 'relay-auth', token: record.token }))
    channel.onmessage = (text) => {
      channel.onmessage = null
      try { if (JSON.parse(text).type === 'relay-hello') return resolve() } catch {}
      reject(new Error('릴레이가 잘못 응답했습니다'))
    }
  }))
  return e2ee.connectDevice(raw, { hostKey: record.hostKey, hello })
}

const deviceName = () => {
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const device = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : Platform.OS === 'web' ? '브라우저' : Platform.OS
  return `휴대폰 (${device})`
}

// 연결 코드로 이 기기를 호스트에 등록하고 목록에 더한다.
export async function pairHost(code: string) {
  await loaded
  const offer = e2ee.decodePairCode(code)
  const signKey = e2ee.signKeyPair()
  const token = e2ee.newToken()
  let opened
  try {
    opened = await openRelay({ ...offer, token: offer.invite }, (transcript) => ({
      t: 'pair', invite: offer.invite, device: { name: deviceName(), signKey: signKey.publicKey, token }, sig: e2ee.sign(transcript, signKey.secretKey),
    }))
  } catch (err) {
    throw (err as Error).message === REVOKED ? new Error('이미 쓰였거나 만료된 연결 코드입니다. 새로 만들어 주세요.') : err
  }
  opened.channel.close()
  const host = `relay:${offer.hostId}`
  paired = { ...paired, [host]: { relay: offer.relay, hostId: offer.hostId, hostKey: offer.hostKey, token, signKey, deviceId: opened.result.deviceId, name: opened.result.name, direct: opened.result.direct ?? null } }
  await savePaired()
  connections.get(host)?.close() // 예전 등록으로 붙어 있던 연결은 새로 붙는다
  connections.delete(host)
  if (!hosts.includes(host)) setHosts([...hosts, host])
  return host
}

// ── 연결 ──

const HELLO_TIMEOUT = 10000
const PROBE_TIMEOUT = 8000, PROBE_MISSES = 3 // 평소 확인: 8초씩 3번 연달아 답이 없어야 끊는다
const RESUME_PROBE_TIMEOUT = 4000 // 앱으로 돌아왔을 때: 반쯤 죽은 연결이 흔하니 한 번에 판단한다

class Connection {
  channel: Channel | null = null
  connected = false
  via: 'direct' | 'relay' | '' = ''
  name = ''
  error = ''
  private nextId = 1
  private retry = 0
  private attempt = 0
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  heard = 0 // 마지막으로 호스트에게서 무언가 받은 때
  private closed = false
  private started = false
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  readonly listeners = new Set<() => void>() // 연결 상태가 바뀌거나 호스트가 바뀌었다고 알릴 때
  readonly terminalListeners = new Set<(e: TerminalEvent) => void>()

  constructor(readonly host: string) {}

  private notify() { for (const fn of this.listeners) fn() }

  private openDirect(url: string) {
    return openSocket(`${url.replace(/^http/, 'ws')}/ws`).then((channel) => ({ channel, via: 'direct' as const }))
  }

  private async openViaRelay(record: Paired) {
    const { channel, result } = await openRelay(record, (transcript) => ({ t: 'auth', device: record.deviceId, sig: e2ee.sign(transcript, record.signKey.secretKey) }))
    if ((result.direct ?? null) !== record.direct || result.name !== record.name) {
      paired = { ...paired, [this.host]: { ...record, direct: result.direct ?? null, name: result.name } }
      savePaired()
    }
    return { channel, via: 'relay' as const }
  }

  // 릴레이 호스트는 Tailscale 주소를 알면 그쪽을 먼저 보고, 잠깐 기다려도 안 되면 릴레이와 겨룬다. 먼저 붙는 쪽을 쓴다.
  private async open(): Promise<{ channel: Channel; via: 'direct' | 'relay' }> {
    // __DEV__를 조건에 바로 써야 릴리스 빌드가 이 줄을 지우고 demo.ts도 번들에서 빠진다.
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- 개발 서버에서만 부른다
    if (__DEV__ && this.host === DEMO_HOST) return { channel: require('./demo').openDemo(e2ee.channelOf), via: 'direct' }
    if (!isRelayHost(this.host)) return this.openDirect(this.host)
    await loaded
    const record = paired[this.host]
    if (!record) throw new Error('등록 정보가 없습니다. 연결 코드로 다시 연결해 주세요.')
    if (!record.direct) return this.openViaRelay(record)
    const direct = record.direct
    return new Promise((resolve, reject) => {
      let done = false, running = 1, relayStarted = false, directError: unknown, relayError: unknown
      const win = (opened: { channel: Channel; via: 'direct' | 'relay' }) => {
        if (done) return opened.channel.close()
        done = true
        clearTimeout(timer)
        resolve(opened)
      }
      const settle = () => { if (!done && relayStarted && running === 0) { done = true; reject(relayError ?? directError) } }
      const startRelay = () => {
        if (relayStarted || done) return
        relayStarted = true
        running++
        this.openViaRelay(record).then(win, (err) => { relayError = err; running--; settle() })
      }
      const timer = setTimeout(startRelay, DIRECT_GRACE)
      this.openDirect(direct).then(win, (err) => { directError = err; running--; startRelay(); settle() })
    })
  }

  async connect() {
    clearTimeout(this.retryTimer)
    if (this.closed) return
    this.started = true
    const attempt = ++this.attempt
    let opened
    try {
      opened = await this.open()
    } catch (err) {
      return this.dropped(attempt, (err as Error).message)
    }
    if (attempt !== this.attempt || this.closed) return opened.channel.close()
    const { channel, via } = opened
    this.channel = channel
    channel.onmessage = (text) => this.receive(text)
    channel.onclose = () => { if (channel === this.channel) { this.channel = null; this.dropped(attempt, '') } }
    try {
      // 열렸는데 인사에 답이 없으면(릴레이가 반쯤 끊긴 경우) 기다리지 않고 다시 붙는다.
      const hello = await Promise.race([
        this.send<{ protocol: number; name: string }>('hello'),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('컴퓨터가 응답하지 않습니다')), HELLO_TIMEOUT)),
      ])
      if (hello.protocol !== PROTOCOL) throw new Error('이 컴퓨터의 Miller Code와 버전이 맞지 않습니다. 둘 다 최신으로 업데이트하세요.')
      this.name = hello.name
      this.via = via
      this.connected = true
      this.heard = Date.now()
      this.retry = 0
      this.error = ''
      this.notify()
      for (const fn of connectedListeners) fn(this.host)
    } catch (err) {
      this.error = (err as Error).message
      channel.close()
    }
  }

  private receive(text: string) {
    this.heard = Date.now()
    let message
    try { message = JSON.parse(text) } catch { return }
    if (message.event === 'changed' || message.event === 'notice') return this.notify()
    if (message.event) { for (const fn of this.terminalListeners) fn(message); return }
    const call = this.pending.get(message.id)
    this.pending.delete(message.id)
    if (message.error) call?.reject(new Error(message.error))
    else call?.resolve(message.result)
  }

  // 끊긴 연결을 정리하고 조금 뒤에 다시 붙는다. 연결이 해제된 기기는 다시 붙지 않는다.
  private dropped(attempt: number, error: string) {
    if (attempt !== this.attempt) return
    this.error = error || (this.connected ? '' : this.error)
    this.connected = false
    for (const call of this.pending.values()) call.reject(new Error('연결이 끊겼습니다'))
    this.pending.clear()
    this.notify()
    if (this.error !== REVOKED) this.retryTimer = setTimeout(() => this.connect(), Math.min(500 * 2 ** this.retry++, 8000) * (0.5 + Math.random())) // 여러 기기가 한꺼번에 몰려 붙지 않게 흩는다
  }

  private send<T>(method: string, ...params: unknown[]): Promise<T> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.channel!.send(JSON.stringify({ id, method, params }))
    })
  }

  call<T>(method: string, ...params: unknown[]): Promise<T> {
    if (!this.started) this.connect()
    if (!this.connected || !this.channel) return Promise.reject(new Error(this.error || `${hostLabel(this.host)}에 연결되어 있지 않습니다`))
    return this.send(method, ...params)
  }

  // 앱으로 돌아오면 바로 확인한다. 휴대폰은 백그라운드에서 연결이 끊겨도 열린 것처럼 남아 있곤 해서, 응답이 없으면 끊고 다시 붙는다.
  // 기다리는 사이 다른 데이터라도 왔으면 살아 있는 것이다.
  wake() {
    if (!this.connected || !this.channel) { this.retry = 0; this.connect(); return }
    this.probe(RESUME_PROBE_TIMEOUT, 1)
  }

  // ping을 보내 본다. timeout 안에 답도 다른 데이터도 없으면 한 번 놓친 것이고, limit번 연달아 놓치면 끊는다.
  // 호스트가 바빠 답이 늦은 것만으로 끊어 버리면, 다시 붙는 요청이 바쁜 호스트에 더 쌓여 점점 나빠진다.
  private probing = false
  private missed = 0
  probe(timeout = PROBE_TIMEOUT, limit = PROBE_MISSES) {
    const current = this.channel
    if (!current || this.probing) return
    this.probing = true
    const before = this.heard
    const timer = setTimeout(() => {
      this.probing = false
      if (current !== this.channel) return
      if (this.heard > before) { this.missed = 0; return }
      if (++this.missed >= limit) { this.missed = 0; current.close() } // 죽은 연결은 close 알림도 늦으니 기다리지 않는다
    }, timeout)
    this.send('ping').then(() => { clearTimeout(timer); this.probing = false; this.missed = 0 }, () => { clearTimeout(timer); this.probing = false })
  }

  // 당겨서 새로고침: 연결을 확인하고(죽었으면 다시 붙는다) 이 호스트를 보는 화면들이 다시 읽게 한다.
  refresh() {
    this.wake()
    this.notify()
  }

  close() {
    this.closed = true
    this.attempt++
    clearTimeout(this.retryTimer)
    this.channel?.close()
  }
}

const connections = new Map<string, Connection>()
// 호스트에 (다시) 붙을 때마다 불린다. 푸시 구독을 알릴 때 쓴다(push.web.ts).
const connectedListeners = new Set<(host: string) => void>()
export const onHostConnected = (fn: (host: string) => void) => {
  connectedListeners.add(fn)
  return () => { connectedListeners.delete(fn) }
}
export function connection(host: string) {
  let conn = connections.get(host)
  if (!conn) {
    conn = new Connection(host)
    connections.set(host, conn)
    conn.connect()
  }
  return conn
}

AppState.addEventListener('change', (state) => {
  if (state === 'active') for (const conn of connections.values()) conn.refresh() // 내려가 있던 동안 바뀐 것을 다시 읽는다
})
// 앱을 켜 둔 채로도 연결이 소리 없이 죽을 수 있다(와이파이↔LTE 전환, 릴레이 끊김). 그러면 요청이 답 없이 걸려
// 화면이 옛 값에 멈춘 채 '연결됨'으로 보인다. 20초 넘게 아무것도 못 받았으면 ping으로 확인하고, 3번 연달아 답이 없으면 다시 붙는다.
setInterval(() => {
  for (const conn of connections.values()) if (conn.connected && Date.now() - conn.heard > 20000) conn.probe()
}, 10000)

// 당겨서 새로고침. 스피너가 너무 빨리 사라지지 않게 잠깐 기다렸다 끝낸다.
export const refreshHosts = (hosts: string[]) => {
  for (const host of hosts) connection(host).refresh()
  return new Promise((done) => setTimeout(done, 700))
}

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
  const via = useSyncExternalStore(sub, () => conn.via)
  return { connected, error, name, via }
}
export const useConnected = (host: string) => useConnection(host).connected

// 연결될 때, 호스트가 바뀌었다고 알릴 때 다시 읽는다(아래 useEffect 참고).
// 받은 값을 요청별로 기억해 둔다. 같은 요청을 쓰는 화면을 새로 열면(보드 → 카드, 돌아가기) 기억한 값으로 바로 그리고 뒤에서 새로 받는다.
const remembered = new Map<string, unknown>()
const sameKey = new Map<string, Set<(value: unknown) => void>>()
// 화면이 이미 받아 둔 값. 다른 화면이 같은 것을 다시 묻지 않고 바로 쓸 때.
export const rememberedValue = <T>(host: string, method: string, ...params: unknown[]) => remembered.get(JSON.stringify([host, method, params])) as T | undefined

const SLOW_ANSWER = 8000
const RETRY_AFTER = 5000
export function useRemote<T>(host: string, method: string, ...params: unknown[]) {
  const key = JSON.stringify([host, method, params])
  const [data, setData] = useState<T | null>(() => (remembered.get(key) as T | undefined) ?? null)
  const [error, setError] = useState('')
  useEffect(() => {
    const listeners = sameKey.get(key) ?? new Set()
    sameKey.set(key, listeners.add(setData as (value: unknown) => void))
    return () => { listeners.delete(setData as (value: unknown) => void) }
  }, [key])
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const load = useCallback(function run() {
    const conn = connection(host)
    if (!conn.connected) return
    clearTimeout(retry.current)
    let settled = false
    // 연결이 소리 없이 죽으면 '연결됨'인 채로 답이 오지 않아 화면이 '불러오는 중'에 멈춘다.
    // 답이 늦으면 연결을 확인한다: 정말 죽었으면(여러 번 답이 없으면) 끊고 다시 붙고, 다시 붙으면 이 화면이 다시 읽는다.
    const slow = setTimeout(() => { if (!settled) conn.probe() }, SLOW_ANSWER)
    call<T>(host, method, ...params).then((value) => {
      remembered.set(key, value); sameKey.get(key)?.forEach((set) => set(value)); setError('')
    }, (err: Error) => {
      if (!connection(host).connected) return // 끊겨서 실패한 것은 연결 상태로 보이고, 다시 붙으면 읽는다
      setError(err.message)
      retry.current = setTimeout(run, RETRY_AFTER) // 바뀜 알림이 없어도 조금 뒤에 다시 받아 본다
    }).finally(() => { settled = true; clearTimeout(slow) })
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  // 주기적으로 묻지 않는다. 다시 읽는 때: 화면에 들어올 때, 호스트가 바뀌었다고 알릴 때(카드·요청·터미널),
  // 다시 연결됐을 때, 앱으로 돌아왔을 때, 당겨서 새로고침할 때.
  useEffect(() => {
    load()
    const off = subscribe(host, load)
    return () => { off(); clearTimeout(retry.current) }
  }, [load, host])
  // 호스트의 답을 기다리지 않고 화면에 먼저 반영한다. 같은 것을 읽는 다른 화면(목록·상세)도 함께 바뀐다.
  // 호스트가 바뀜을 알리면 다시 읽어 실제 값으로 맞춰진다.
  const change = useCallback((update: (value: T) => T) => {
    const current = remembered.get(key) as T | undefined
    if (current == null) return
    const next = update(current)
    remembered.set(key, next)
    sameKey.get(key)?.forEach((set) => set(next))
  }, [key])
  return { data, error, reload: load, change }
}

// ── 호스트 목록 ──
// 기기에 저장한다. 웹앱은 자기를 내려준 호스트를 늘 첫째로 둔다(릴레이가 내려준 웹앱이면 두지 않는다).
// 앱은 빌드할 때 준 EXPO_PUBLIC_MILLER_URL을 처음 목록으로 쓴다.

const HOSTS_KEY = 'miller-code-hosts'
let home: string | null = null
let hosts: string[] = []
const hostListeners = new Set<() => void>()

// 이 웹앱을 컴퓨터(Miller Code)가 직접 내려줬으면 그 컴퓨터를 기본으로 넣는다.
// GitHub Pages에서 받았으면 /miller-host.json이 없으니 넣지 않는다.
const findHome = async () => {
  if (Platform.OS !== 'web' || typeof location === 'undefined') return null
  try {
    const answer = await (await fetch('/miller-host.json', { cache: 'no-store' })).json()
    if (answer?.host === true) return location.origin
  } catch {}
  return null
}

const loaded = Promise.all([findHome(), AsyncStorage.getItem(HOSTS_KEY), AsyncStorage.getItem(PAIRED_KEY)]).then(([found, saved, savedPaired]) => {
  home = found
  paired = savedPaired ? JSON.parse(savedPaired) : {}
  const list: string[] = saved ? JSON.parse(saved) : process.env.EXPO_PUBLIC_MILLER_URL ? [hostUrl(process.env.EXPO_PUBLIC_MILLER_URL)] : []
  hosts = [...new Set([...(__DEV__ ? [DEMO_HOST] : []), ...(home ? [home] : []), ...list])]
  for (const fn of hostListeners) fn()
}).catch(() => {})

function setHosts(next: string[]) {
  hosts = next
  AsyncStorage.setItem(HOSTS_KEY, JSON.stringify(next.filter((h) => h !== home && h !== DEMO_HOST))).catch(() => {})
  for (const fn of hostListeners) fn()
}
export const isHome = (host: string) => host === home
// 주소나 연결 코드를 받는다. 연결 코드면 등록부터 한다.
export async function addHost(input: string) {
  if (input.includes(CODE_MARK)) return pairHost(input)
  const url = hostUrl(input)
  if (!hosts.includes(url)) setHosts([...hosts, url])
  return url
}
const CODE_MARK = 'miller1-'
export function removeHost(host: string) {
  if (host === home) return
  setHosts(hosts.filter((h) => h !== host))
  connections.get(host)?.close()
  connections.delete(host)
  if (paired[host]) {
    const { [host]: _removed, ...rest } = paired
    paired = rest
    savePaired()
  }
}
const subscribeHosts = (fn: () => void) => {
  hostListeners.add(fn)
  return () => { hostListeners.delete(fn) }
}
export const useHosts = () => useSyncExternalStore(subscribeHosts, () => hosts)
