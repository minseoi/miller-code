// shared/e2ee.js의 타입(휴대폰 앱이 TypeScript로 쓴다)
export type Channel = {
  send(text: string): void
  close(): void
  onmessage: ((text: string) => void) | null
  onclose: (() => void) | null
}
export type RawChannel = Channel & { deliver(text: string): void; closed(): void }
export type SignKey = { publicKey: string; secretKey: string }
export type PairOffer = { relay: string; hostKey: string; hostId: string; invite: string; name: string; expires?: number }
export type E2ee = {
  channelOf(send: (text: string) => void, close: () => void): RawChannel
  hostIdOf(publicKey: Uint8Array): string
  tokenHash(token: string): string
  newToken(): string
  decodePairCode(text: string): PairOffer
  connectDevice(raw: Channel, options: { hostKey: string; hello: (transcript: Uint8Array) => object }): Promise<{ channel: Channel; result: any }>
  signKeyPair(): SignKey
  sign(transcript: Uint8Array, secretKey: string): string
}
export function createE2ee(nacl: unknown): E2ee
export const CODE_PREFIX: string
