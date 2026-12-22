// 5초마다, 창으로 돌아올 때, 그리고 이름으로 부를 때(refresh('git')) 다시 읽는다.
import { useEffect, useRef } from 'react'

const named = new Map<string, Set<() => void>>()
export const refresh = (name: string) => { for (const fn of named.get(name) ?? []) fn() }

export function useRefresh(name: string, load: () => void, interval = 5000) {
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    const run = () => latest.current()
    if (!named.has(name)) named.set(name, new Set())
    named.get(name)!.add(run)
    const timer = setInterval(run, interval)
    addEventListener('focus', run)
    return () => { named.get(name)!.delete(run); clearInterval(timer); removeEventListener('focus', run) }
  }, [name, interval])
}
