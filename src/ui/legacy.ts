// ponytail: 아직 옮기지 않은 옛 화면 코드(renderer.js 등)의 전역. 모두 React로 옮기면 이 파일을 지운다.
type LegacyTab = { file?: string | null; saved?: string; name: string }
declare const currentFolder: string | null
declare const tabs: Map<number, LegacyTab>
declare function activate(id: number): void
declare function newText(options: { name: string; file?: string; content?: string; saved?: string }): number
declare function showTitle(t: LegacyTab): void
declare function showBar(t: LegacyTab): void
declare function showDirty(t: LegacyTab): void
declare function ask(title: string, detail: string, action: string): Promise<boolean>
declare function makeResizable(handle: HTMLElement, panel: HTMLElement, key: string, widthAt: (x: number) => number): void

export const legacy = {
  folder: () => currentFolder,
  tabs: () => tabs,
  activate: (id: number) => activate(id),
  newText: (options: Parameters<typeof newText>[0]) => newText(options),
  retitle: (t: LegacyTab, dirty = false) => { showTitle(t); showBar(t); if (dirty) showDirty(t) },
  ask: (title: string, detail: string, action: string) => ask(title, detail, action),
  makeResizable: (handle: HTMLElement, panel: HTMLElement, key: string, widthAt: (x: number) => number) => makeResizable(handle, panel, key, widthAt),
}

// 옛 코드가 부르는 함수를 React 쪽이 채운다.
export function expose(functions: Record<string, (...args: any[]) => unknown>) {
  Object.assign(window, functions)
}
