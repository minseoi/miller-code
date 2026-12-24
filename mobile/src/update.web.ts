// 새 버전이 올라왔는지 본다. 아이폰은 홈 화면 앱을 백그라운드에 오래 살려 두어, 다시 켜도 옛 화면이 이어진다.
// 앱으로 돌아올 때와 15분마다 version.json을 이 빌드의 버전(index.html의 miller-version)과 견준다.
import { useEffect, useState } from 'react'

const current = () => document.querySelector<HTMLMetaElement>('meta[name="miller-version"]')?.content
// manifest.json 옆에 있다(GitHub Pages는 /miller-code, 컴퓨터가 내려주면 /).
const versionUrl = () => {
  const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href
  return manifest ? manifest.replace(/manifest\.json$/, 'version.json') : null
}

export function useUpdate() {
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    const mine = current()
    const url = versionUrl()
    if (!mine || !url) return // 개발 서버(expo start)에는 없다
    const check = () => {
      if (document.visibilityState !== 'visible') return
      fetch(url, { cache: 'no-store' }).then((r) => r.json()).then((latest: { version?: string }) => {
        if (latest.version && latest.version !== mine) setAvailable(true)
      }, () => {})
    }
    check()
    document.addEventListener('visibilitychange', check)
    const timer = setInterval(check, 15 * 60 * 1000)
    return () => { document.removeEventListener('visibilitychange', check); clearInterval(timer) }
  }, [])
  return available
}

// 서비스 워커도 새것으로 바꾸고 다시 읽는다. 화면은 늘 새로 받아 오므로 다시 읽으면 새 버전이 뜬다.
export async function applyUpdate() {
  try { await (await navigator.serviceWorker?.getRegistration())?.update() } catch {}
  location.reload()
}
