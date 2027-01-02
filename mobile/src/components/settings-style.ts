// 설정 하위 화면들이 같이 쓰는 모양
import { StyleSheet } from 'react-native'
import { type Colors, font, radius, size } from '../theme'
import { bottomInset } from '../safe-area'

export const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 16, gap: 8, paddingBottom: bottomInset(32) },
  heading: { marginTop: 8, paddingHorizontal: 16, fontSize: font.meta, fontWeight: '600', color: color.muted },
  group: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: color.card },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: size.lg, paddingVertical: 12, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.sep },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 16 },
  input: { flex: 1, height: size.lg, paddingHorizontal: 12, fontSize: font.body, color: color.text, borderRadius: radius.md, borderWidth: 1, borderColor: color.line, backgroundColor: color.bg },
  button: { height: size.lg, justifyContent: 'center', paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: color.accent },
  off: { backgroundColor: color.fill },
  offText: { color: color.gutter },
  buttonText: { fontSize: font.body, fontWeight: '600', color: color.onAccent },
  text: { fontSize: font.body, color: color.text },
  small: { fontSize: font.meta },
  hint: { paddingHorizontal: 16, fontSize: font.meta, lineHeight: 18, color: color.muted },
  error: { paddingHorizontal: 16, color: color.error },
  remove: { fontSize: font.body, color: color.error },
  check: { fontSize: 16, color: color.accentText },
})
