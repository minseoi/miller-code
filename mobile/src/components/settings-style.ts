// 설정 하위 화면들이 같이 쓰는 모양
import { StyleSheet } from 'react-native'
import { type Colors } from '../theme'
import { bottomInset } from '../safe-area'

export const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 16, gap: 8, paddingBottom: bottomInset(32) },
  heading: { marginTop: 8, paddingHorizontal: 4, fontSize: 13, fontWeight: '600', color: color.muted },
  group: { borderRadius: 10, overflow: 'hidden', backgroundColor: color.bar },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10 },
  input: { flex: 1, height: 38, paddingHorizontal: 10, fontSize: 15, color: color.text, borderRadius: 8, borderWidth: 1, borderColor: color.line, backgroundColor: color.bg },
  button: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, backgroundColor: color.accent },
  buttonText: { fontSize: 14, fontWeight: '600', color: color.onAccent },
  text: { fontSize: 16, color: color.text },
  small: { fontSize: 12 },
  hint: { paddingHorizontal: 4, fontSize: 12, lineHeight: 17, color: color.muted },
  error: { paddingHorizontal: 4, color: color.error },
  remove: { fontSize: 14, color: color.error },
  check: { fontSize: 16, color: color.accentText },
})
