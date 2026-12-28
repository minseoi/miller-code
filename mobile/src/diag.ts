// 진단 기록(웹만, diag.web.ts). 앱에서는 아무것도 하지 않는다.
export type DiagEntry = { t: number; src: string; msg: string; data?: unknown }
export function diag(_msg: string, _data?: unknown) {}
export async function readDiag(): Promise<DiagEntry[]> { return [] }
export async function clearDiag() {}
