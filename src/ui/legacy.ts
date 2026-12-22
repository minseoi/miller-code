// ponytail: 아직 옮기지 않은 옛 화면 코드(renderer.js 등)의 전역. 모두 React로 옮기면 이 파일을 지운다.
export type LegacyTab = { file?: string | null; saved?: string; name: string; folder: string; area: 'main' | 'float'; session?: string | null; sessionTitle?: string | null; term: { focus(): void; getText(): string } }
declare const currentFolder: string | null
declare const tabs: Map<number, LegacyTab>
declare const activeId: number | null
declare function floatEnabled(): boolean
declare function floatOpen(): boolean
declare function openFloat(): void
declare function openFolder(space?: { path: string; name: string }): Promise<boolean | undefined>
declare function removeSpace(space: { path: string; name: string }): Promise<void>
declare function newClaude(epic?: string): void
declare function confirmClose(id: number): Promise<void>
declare function sendAnswer(session: string, number: string, questions: unknown[], picks: number[][], texts: string[]): Promise<void>
declare function enableFloat(enabled: boolean): void
declare function wasSaved(t: LegacyTab, content: string, saved: { file: string; name: string }): void
declare function activate(id: number): void
declare function newText(options: { name: string; file?: string; content?: string; saved?: string }): number
declare function showTitle(t: LegacyTab): void
declare function showBar(t: LegacyTab): void
declare function showDirty(t: LegacyTab): void
declare function makeResizable(handle: HTMLElement, panel: HTMLElement, key: string, widthAt: (x: number) => number): void

export const legacy = {
  folder: () => currentFolder,
  tabs: () => tabs,
  activate: (id: number) => activate(id),
  newText: (options: Parameters<typeof newText>[0]) => newText(options),
  showTitle: (t: LegacyTab) => showTitle(t),
  retitle: (t: LegacyTab, dirty = false) => { showTitle(t); showBar(t); if (dirty) showDirty(t) },
  activeId: () => activeId,
  floatOpen: () => floatOpen(),
  openFloat: () => openFloat(),
  openFolder: (space?: { path: string; name: string }) => openFolder(space),
  removeSpace: (space: { path: string; name: string }) => removeSpace(space),
  newClaude: (epic?: string) => newClaude(epic),
  confirmClose: (id: number) => confirmClose(id),
  sendAnswer: (session: string, number: string, questions: unknown[], picks: number[][], texts: string[]) => sendAnswer(session, number, questions, picks, texts),
  focusTerminal: () => { if (activeId !== null) tabs.get(activeId)?.term.focus() },
  floatEnabled: () => floatEnabled(),
  enableFloat: (enabled: boolean) => enableFloat(enabled),
  wasSaved: (t: LegacyTab, content: string, saved: { file: string; name: string }) => wasSaved(t, content, saved),
  makeResizable: (handle: HTMLElement, panel: HTMLElement, key: string, widthAt: (x: number) => number) => makeResizable(handle, panel, key, widthAt),
}

// 옛 코드가 부르는 함수를 React 쪽이 채운다.
export function expose(functions: Record<string, (...args: any[]) => unknown>) {
  Object.assign(window, functions)
}
