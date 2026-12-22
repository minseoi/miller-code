// 데스크톱과 휴대폰이 같이 쓰는 Git 상태의 모양(src/git.js가 돌려주는 값)
export type GitFile = { path: string; from?: string; index: string; work: string; staged: boolean; unstaged: boolean }
export type Commit = { hash: string; subject: string; author: string; time: number; refs: string[]; column: number; top: number[]; pass: number[]; bottom: number[]; stub: number | null; dashed: boolean }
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
export type Entry = { name: string; dir: boolean }

// 이름을 바꾼 파일은 옛 경로도 같이 넣고 빼야 한다.
export const stagePaths = (files: GitFile[]) => files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path]))
export const COMMITS_STEP = 200
