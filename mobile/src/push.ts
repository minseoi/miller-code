// 앱(iOS·Android)의 푸시는 아직 없다. 웹은 push.web.ts.
export type PushState = 'loading' | 'unsupported' | 'install' | 'denied' | 'off' | 'on'
export const usePush = (_hosts: string[]) => ({ state: 'unsupported' as PushState, enable: async () => {}, disable: async () => {} })
