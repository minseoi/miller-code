// 변경·그래프 탭이 함께 쓰는 Git 상태
import { useCallback, useEffect, useRef, useState } from 'react'
import { type ChangedFile, type GitState, api } from '../api'
import { folder as currentFolder } from '../workspace'
import { useRefresh } from '../refresh'

export { COMMITS_STEP } from '../../../shared/git'
import { COMMITS_STEP } from '../../../shared/git'

export function useGit(active: boolean) {
  const [data, setData] = useState<GitState | null>(null)
  const [known, setKnown] = useState(false) // 저장소인지 한 번이라도 알아냈는지
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [openCommit, setOpenCommit] = useState<string | null>(null)
  const [commitFiles, setCommitFiles] = useState(new Map<string, ChangedFile[] | { error: string }>())
  const busyRef = useRef(false)
  const activeRef = useRef(active)
  activeRef.current = active
  const request = useRef(0)
  const limit = useRef(COMMITS_STEP)
  const folder = useRef<string | null>(null)
  const [all, setAllState] = useState(localStorage.getItem('graphAll') === '1') // 그래프에 모든 브랜치를 보는지
  const allRef = useRef(all)
  const failed = useRef(false)

  const load = useCallback(async () => {
    if (!activeRef.current || busyRef.current) return
    if (folder.current !== currentFolder()) {
      folder.current = currentFolder()
      limit.current = COMMITS_STEP
      setOpenCommit(null)
      setCommitFiles(new Map())
      setError('')
    }
    const current = ++request.current
    const { value, error } = await api.git<GitState | null>('load', limit.current, allRef.current)
    if (current !== request.current || busyRef.current) return // 더 최근 요청이 있거나 작업 중에 읽은 오래된 상태
    if (error) {
      failed.current = true
      return setError(error)
    }
    if (failed.current) setError('')
    failed.current = false
    setKnown(true)
    setData((old) => (JSON.stringify(old) === JSON.stringify(value) ? old : value ?? null))
  }, [])
  useRefresh('git', load)
  useEffect(() => { if (active) load() }, [active, load])

  // 작업이 끝날 때까지 다른 버튼을 막고, 끝나면 성공이든 실패든 다시 읽는다. 성공하면 true
  const run = async (action: string, ...args: unknown[]) => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError('')
    const result = await api.git(action, ...args)
    busyRef.current = false
    setBusy(false)
    await load()
    if (result.error) setError(result.error)
    return !result.error
  }

  const toggleCommit = async (hash: string) => {
    const opening = openCommit !== hash
    setOpenCommit(opening ? hash : null)
    if (!opening || commitFiles.has(hash)) return
    const { value, error } = await api.git<ChangedFile[]>('commitFiles', hash)
    setCommitFiles((old) => new Map(old).set(hash, error ? { error } : value ?? []))
  }

  const more = () => { limit.current += COMMITS_STEP; load() }
  const setAll = (on: boolean) => {
    localStorage.setItem('graphAll', on ? '1' : '')
    allRef.current = on
    setAllState(on)
    load()
  }

  return { data, repo: known ? !!data : true, error, busy, run, openCommit, commitFiles, toggleCommit, more, all, setAll }
}
export type Git = ReturnType<typeof useGit>
