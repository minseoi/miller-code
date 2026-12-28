// 호스트의 Claude Code 계정과 사용 한도(claude:account). 데스크톱 설정과 휴대폰 설정이 같이 쓴다.
export type ClaudeLimit = { used: number; resetsAt: string | null } // used: 쓴 비율(%)
export type ClaudeAccount = {
  account: { email: string | null; name: string | null; organization: string | null; plan: string | null } | null
  usage: { session: ClaudeLimit | null; week: ClaudeLimit | null; weekOpus: ClaudeLimit | null; weekSonnet: ClaudeLimit | null } | null
  error: string
}

export const LIMIT_NAMES = [['session', '현재 세션(5시간)'], ['week', '이번 주(모든 모델)'], ['weekOpus', '이번 주(Opus)'], ['weekSonnet', '이번 주(Sonnet)']] as const

// 초기화까지 남은 시간: '2시간 10분 뒤', 하루가 넘으면 '12월 30일 (화) 오후 7:00'
export function resetText(at: string | null, now = Date.now()): string {
  if (!at) return ''
  const ms = new Date(at).getTime() - now
  if (!(ms > 0)) return '곧 초기화'
  const min = Math.round(ms / 60000)
  if (min < 60) return `${min}분 뒤 초기화`
  if (min < 24 * 60) return `${Math.floor(min / 60)}시간 ${min % 60}분 뒤 초기화`
  return `${new Date(at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })} 초기화`
}
