// preload.js가 창에 내놓은 API. 메인 프로세스와 주고받는 값의 모양이다.
export type Result<T> = { value?: T; error?: string }
export type { ChangedFile, Commit, Entry, GitFile, GitState } from '../../shared/git'
import type { Entry } from '../../shared/git'

export type { Card, Epic, Question, Session } from '../../shared/board'
import type { Card, Epic, Session } from '../../shared/board'
export type SessionList = { sessions: Session[]; epics: Epic[]; tabs: Record<string, { session: string; title: string } | undefined> }
// host가 있으면 다른 컴퓨터의 작업 공간이다. path는 'miller://호스트/폴더'.
export type Space = { path: string; name: string; host?: string }
export const isRemote = (dir: string | null | undefined) => !!dir?.startsWith('miller://')
// 원격 공간 이름에서 그 호스트의 폴더만 꺼낸다(화면에 보일 때).
export const hostPath = (dir: string) => (isRemote(dir) ? dir.slice(dir.indexOf('/', 'miller://'.length)) : dir)
// 원격 공간의 호스트 주소
export const hostOf = (dir: string) => decodeURIComponent(dir.slice('miller://'.length, dir.indexOf('/', 'miller://'.length)))
export type Peer = { name: string; host: string; online: boolean; os: string }
export type HostStatus = { status: 'connecting' | 'connected' | 'disconnected'; error: string; name?: string; via?: 'direct' | 'relay' | '' }
// 릴레이(Tailscale 없는 기기가 붙는 길)의 설정과 상태, 연결한 기기
export type Device = { id: string; name: string; pairedAt: number; lastSeen: number; online: boolean }
export type RelayInfo = { status: 'off' | 'connecting' | 'connected' | 'disconnected'; error: string; url: string; hasSecret: boolean; devices: Device[] }
// IPC 오류에서 Electron이 붙인 앞부분을 뗀다.
export const errorText = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
// 복사본 모드: 원격 공간의 파일을 이 컴퓨터 폴더(dir)에 받아 둔 상태
export type MirrorStatus = { state: 'syncing' | 'synced' | 'offline' | 'error'; dir: string; files?: number; changed?: number; error?: string; at: number
  progress?: { phase: 'list' | 'check' | 'fetch'; files: number; totalFiles: number; bytes: number; totalBytes: number } }
export type SpaceCounts = { decisions: number; unread: number }

type Api = {
  listSessions(folder?: string): Promise<SessionList>
  spaceCounts(folders: string[]): Promise<(SpaceCounts | null)[]>
  renameSessionById(id: string, name: string): Promise<void>
  loadBoard(session: string): Promise<Card[]>
  markRead(session: string, id: string): Promise<void>
  readAll(session: string): Promise<void>
  followUp(session: string, cardId: string, text: string): Promise<void>
  addRequest(session: string, cardId: string, text: string): Promise<void>
  cancelCard(session: string, cardId: string): Promise<void>
  epics(action: string, ...args: unknown[]): Promise<any>
  onBoardsChanged(listener: () => void): void
  listFiles(dirs: string[]): Promise<Record<string, Entry[]>>
  readFile(file: string): Promise<{ value?: string; file?: string; error?: string }>
  createFile(dir: string, name: string, isFolder: boolean): Promise<{ error?: string }>
  renameFile(file: string, name: string): Promise<{ error?: string; name: string; from: string; to: string }>
  duplicateFile(file: string): Promise<{ error?: string; name: string }>
  copyFilePath(file: string): Promise<void>
  revealFile(file: string): Promise<void>
  trashFile(file: string): Promise<{ error?: string; target: string }>
  git<T = unknown>(action: string, ...args: unknown[]): Promise<Result<T>>
  [name: string]: any // ponytail: 아직 React로 옮기지 않은 화면이 쓰는 나머지. 옮기면서 타입을 채운다
}

declare global {
  interface Window { millerCode: Api }
}

// 작업 공간에 딸린 요청은 첫 인자로 작업 폴더를 받는다. api는 지금 연 작업 공간을, apiIn(dir)은 그 공간을 채워 부른다.
const SCOPED = ['listSessions', 'renameSession', 'renameSessionById', 'createTerminal', 'openSession', 'newSession', 'uploadFile', 'loadTabs', 'loadBoard', 'markRead', 'readAll', 'answer', 'followUp', 'addRequest', 'cancelCard',
  'listFiles', 'readFile', 'createFile', 'renameFile', 'duplicateFile', 'copyFilePath', 'revealFile', 'trashFile', 'readDocument', 'saveDocument', 'git', 'epics', 'runners']
const raw = window.millerCode
const bind = (dir: () => string | null): Api => Object.fromEntries(Object.keys(raw).map((key) =>
  [key, SCOPED.includes(key) ? (...args: unknown[]) => raw[key](dir(), ...args) : raw[key]])) as Api
let current: string | null = null
export const setCurrentSpace = (dir: string | null) => { current = dir }
export const api = bind(() => current)
export const apiIn = (dir: string) => bind(() => dir)
