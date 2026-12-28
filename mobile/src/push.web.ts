// 푸시 알림(카드가 완료되거나 결정이 필요해지면). 컴퓨터가 보내고(src/push.js) 서비스 워커가 띄운다(scripts/pwa.js).
// 브라우저는 구독을 VAPID 키 하나에 묶어 하나만 만든다. 그래서 키 쌍을 이 기기가 만들어 두고,
// 구독과 함께 붙는 컴퓨터마다 건넨다. 컴퓨터는 그 키로 이 구독에만 보낼 수 있다.
// 아이폰은 iOS 16.4부터, 홈 화면에 추가한 웹앱에서만 된다.
import { useCallback, useEffect, useState } from 'react'
import { call, onHostConnected } from './remote'

export type PushState = 'loading' | 'unsupported' | 'install' | 'denied' | 'off' | 'on'

const VAPID_KEY = 'miller-code-vapid'
type Vapid = { publicKey: string; privateKey: string }

const base64url = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const bytesOf = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

const savedVapid = (): Vapid | null => { try { return JSON.parse(localStorage.getItem(VAPID_KEY) ?? 'null') } catch { return null } }
async function newVapid(): Promise<Vapid> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
  const vapid = { publicKey: base64url(await crypto.subtle.exportKey('raw', pair.publicKey)), privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d! }
  localStorage.setItem(VAPID_KEY, JSON.stringify(vapid))
  return vapid
}

const supported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

async function currentSubscription() {
  if (!supported()) return null
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.pushManager.getSubscription()) ?? null
}

// 이 기기의 구독을 그 컴퓨터에 알린다. 이미 알렸어도 다시 보내면 덮어쓴다.
async function registerWith(host: string) {
  const subscription = await currentSubscription()
  const vapid = savedVapid()
  if (!subscription || !vapid || Notification.permission !== 'granted') return
  await call(host, 'push:subscribe', subscription.toJSON(), vapid, host)
}

// 컴퓨터에 붙을 때마다 구독을 알린다. 알림을 켠 뒤 더한 컴퓨터도 이렇게 받는다.
onHostConnected((host) => { registerWith(host).catch(() => {}) })

async function readState(): Promise<PushState> {
  if (!supported()) return isIos() && !standalone() ? 'install' : 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  return Notification.permission === 'granted' && (await currentSubscription()) && savedVapid() ? 'on' : 'off'
}

export function usePush(hosts: string[]) {
  const [state, setState] = useState<PushState>('loading')
  const refresh = useCallback(() => { readState().then(setState, () => setState('unsupported')) }, [])
  useEffect(refresh, [refresh])

  // 버튼을 누른 그 자리에서 권한을 물어야 한다(iOS).
  const enable = async () => {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') { refresh(); throw new Error('알림이 허용되지 않았습니다') }
    const registration = await navigator.serviceWorker.ready
    let subscription = await registration.pushManager.getSubscription()
    let vapid = savedVapid()
    if (subscription && !vapid) { await subscription.unsubscribe(); subscription = null } // 키를 잃었으면 새로 구독한다
    vapid ??= await newVapid()
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(vapid.publicKey) })
    const results = await Promise.allSettled(hosts.map(registerWith))
    refresh()
    if (results.length && results.every((r) => r.status === 'rejected')) throw new Error('컴퓨터에 알리지 못했습니다. 연결되면 다시 알립니다.')
  }
  const disable = async () => {
    const subscription = await currentSubscription()
    if (subscription) {
      await Promise.allSettled(hosts.map((host) => call(host, 'push:unsubscribe', subscription.endpoint)))
      await subscription.unsubscribe()
    }
    refresh()
  }
  return { state, enable, disable }
}
