// preload.js가 창에 내놓은 API. 메인 프로세스와 주고받는 값의 모양이다.
export type Result<T> = { value?: T; error?: string }
export type Entry = { name: string; dir: boolean }
export type GitFile = { path: string; from?: string; index: string; work: string; staged: boolean; unstaged: boolean }
export type Commit = { hash: string; subject: string; author: string; time: number; refs: string[]; column: number; top: number[]; pass: number[]; bottom: number[] }
export type GitState = {
  branch: string
  upstream: string | null
  ahead: number
  behind: number
  files: GitFile[]
  commits: Commit[]
  more: boolean
  branches: { local: string[]; remote: string[] }
}
export type ChangedFile = { path: string; from?: string; state: string }

export type Session = { id: string; title: string; updatedAt: number; decisions: number; unread: number; epic?: string | null }
export type Epic = { id: string; title: string; closed?: boolean }
export type SessionList = { sessions: Session[]; epics: Epic[]; tabs: Record<string, { session: string; title: string } | undefined> }
export type Question = { question: string; options: string[]; multi?: boolean }
export type Card = {
  id: string
  title: string
  status: 'needs_decision' | 'waiting' | 'working' | 'done'
  body?: string
  question?: string
  questions?: Question[]
  options?: string[]
  answer?: string
  result?: string
  steps?: { text: string; done: boolean }[]
  read?: boolean
}
export type Space = { path: string; name: string }
export type SpaceCounts = { decisions: number; unread: number }

type Api = {
  listSessions(folder?: string): Promise<SessionList>
  spaceCounts(folders: string[]): Promise<(SpaceCounts | null)[]>
  renameSessionById(id: string, name: string): Promise<void>
  loadBoard(session: string): Promise<Card[]>
  moveCard(session: string, id: string, status: Card['status'], beforeId?: string | null): Promise<void>
  markRead(session: string, id: string): Promise<void>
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
export const api = window.millerCode
