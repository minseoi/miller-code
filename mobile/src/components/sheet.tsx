// 화면 가운데에 뜨는 메뉴와 입력 창. 시스템 창(Alert·confirm) 대신 직접 그린다.
import { useEffect, useState } from 'react'
import { Keyboard, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { type Colors, useStyles } from '../theme'

// 창이 사라지는 동안(fade) 내용이 먼저 비면 빈 틀만 잠깐 보인다. 닫히는 동안은 마지막 내용을 그대로 그린다.
function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value)
  if (value && value !== last) setLast(value)
  return value ?? last
}

export type MenuItem = { label: string; onPress: () => unknown; danger?: boolean; hidden?: boolean }

// 제목(묻는 말)과 고를 것이 하나뿐이면 확인 창으로 보고, 묻는 말 아래에 [취소 | 동작]을 좌우로 놓는다.
export function Menu({ title, items, onClose, cancelLabel = '취소' }: { title?: string; items: MenuItem[] | null; onClose: () => void; cancelLabel?: string }) {
  const styles = useStyles(makeStyles)
  const shown = { items: useLast(items), title: useLast(items ? title ?? '' : null) }
  const visible = shown.items?.filter((item) => !item.hidden) ?? []
  if (shown.title && visible.length === 1) {
    const [action] = visible
    return (
      <Modal visible={!!items} transparent animationType="fade" onRequestClose={onClose}>
        <Pressable style={styles.backdrop} onPress={onClose}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.message}>{shown.title}</Text>
            <View style={styles.buttons}>
              <Pressable style={[styles.button, styles.secondary]} onPress={onClose}><Text style={styles.secondaryText}>{cancelLabel}</Text></Pressable>
              <Pressable style={[styles.button, action.danger ? styles.dangerButton : styles.primary]} onPress={() => { onClose(); action.onPress() }}>
                <Text style={action.danger ? styles.dangerText : styles.primaryText}>{action.label}</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    )
  }
  return (
    <Modal visible={!!items} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={styles.sheet}>
          {!!shown.title && <Text style={styles.title} numberOfLines={1}>{shown.title}</Text>}
          {shown.items?.filter((item) => !item.hidden).map((item) => (
            <Pressable key={item.label} style={styles.item} onPress={() => { onClose(); item.onPress() }}>
              <Text style={[styles.itemText, item.danger && styles.danger]}>{item.label}</Text>
            </Pressable>
          ))}
          <Pressable style={styles.item} onPress={onClose}><Text style={styles.cancel}>{cancelLabel}</Text></Pressable>
        </View>
      </Pressable>
    </Modal>
  )
}

// submit이 실패하면 오류를 보여 주고 창을 그대로 둔다.
export type PromptRequest = { title: string; value?: string; action?: string; multiline?: boolean; placeholder?: string; submit: (value: string) => Promise<unknown> }

const ids = new WeakMap<PromptRequest, number>()
let nextId = 0
const idOf = (request: PromptRequest) => ids.get(request) ?? (ids.set(request, ++nextId), nextId)

export function Prompt({ request, onClose }: { request: PromptRequest | null; onClose: () => void }) {
  const shown = useLast(request)
  return (
    <Modal visible={!!request} transparent animationType="fade" onRequestClose={onClose}>
      {shown && <PromptBody key={idOf(shown)} request={shown} onClose={onClose} />}
    </Modal>
  )
}

function PromptBody({ request, onClose }: { request: PromptRequest; onClose: () => void }) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const [value, setValue] = useState(request.value ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (busy || !value.trim()) return
    setBusy(true)
    try {
      await request.submit(value.trim())
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const keyboard = useKeyboardCover()
  return (
    <Pressable style={[styles.backdrop, { paddingBottom: keyboard }]} onPress={onClose}>
      <Pressable style={styles.sheet} onPress={() => {}}>
        <Text style={styles.title}>{request.title}</Text>
        {request.multiline
          ? (
              <TextInput
                style={[styles.input, styles.area]}
                value={value}
                onChangeText={(text) => { setValue(text); setError('') }}
                autoFocus
                multiline
                textAlignVertical="top"
                placeholder={request.placeholder}
                placeholderTextColor={color.muted}
              />
            )
          : (
              <TextInput
                style={styles.input}
                value={value}
                onChangeText={(text) => { setValue(text); setError('') }}
                onSubmitEditing={submit}
                autoFocus
                selectTextOnFocus
                maxLength={80}
                placeholder={request.placeholder}
                placeholderTextColor={color.muted}
                returnKeyType="done"
              />
            )}
        {!!error && <Text style={styles.error}>{error}</Text>}
        <View style={styles.buttons}>
          <Pressable style={styles.button} onPress={onClose}><Text style={styles.cancel}>취소</Text></Pressable>
          <Pressable style={[styles.button, styles.primary, (!value.trim() || busy) && { opacity: 0.4 }]} disabled={!value.trim() || busy} onPress={submit}>
            <Text style={styles.primaryText}>{request.action ?? '확인'}</Text>
          </Pressable>
        </View>
      </Pressable>
    </Pressable>
  )
}

// 키보드가 화면 아래를 가리는 높이. 입력 창을 그 위로 올리는 데 쓴다.
// 웹(iOS Safari)은 키보드가 떠도 화면 크기가 그대로라 visualViewport로 보이는 영역을 잰다.
function useKeyboardCover() {
  const [cover, setCover] = useState(0)
  useEffect(() => {
    if (Platform.OS === 'web') {
      const view = typeof window !== 'undefined' ? window.visualViewport : null
      if (!view) return
      const check = () => setCover(Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)))
      check()
      view.addEventListener('resize', check)
      view.addEventListener('scroll', check)
      return () => { view.removeEventListener('resize', check); view.removeEventListener('scroll', check) }
    }
    const show = Keyboard.addListener('keyboardDidShow', (e) => setCover(e.endCoordinates.height))
    const hide = Keyboard.addListener('keyboardDidHide', () => setCover(0))
    return () => { show.remove(); hide.remove() }
  }, [])
  return cover
}

const makeStyles = (color: Colors) => StyleSheet.create({
  // 가운데에 띄운다. 키보드가 뜨면 아래 여백(paddingBottom)만큼 위로 비켜 남은 영역의 가운데에 온다.
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { width: '100%', maxWidth: 400, padding: 8, borderRadius: 14, backgroundColor: color.bar, gap: 2 },
  title: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, fontSize: 13, fontWeight: '600', color: color.muted },
  item: { paddingHorizontal: 12, paddingVertical: 13, borderRadius: 8 },
  itemText: { fontSize: 16, color: color.text },
  danger: { color: color.error },
  cancel: { fontSize: 16, color: color.muted, textAlign: 'center' },
  input: { margin: 8, padding: 10, fontSize: 16, color: color.text, borderRadius: 8, borderWidth: 1, borderColor: color.line, backgroundColor: color.bg },
  area: { minHeight: 120, maxHeight: 260 },
  error: { marginHorizontal: 12, color: color.error },
  buttons: { flexDirection: 'row', gap: 8, padding: 8 },
  button: { flex: 1, alignItems: 'center', padding: 12, borderRadius: 8 },
  primary: { backgroundColor: color.accent },
  primaryText: { fontSize: 15, fontWeight: '600', color: color.onAccent },
  message: { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 8, fontSize: 16, lineHeight: 23, color: color.text },
  secondary: { backgroundColor: color.fill },
  secondaryText: { fontSize: 15, fontWeight: '600', color: color.text },
  dangerButton: { backgroundColor: color.error },
  dangerText: { fontSize: 15, fontWeight: '600', color: '#fff' },
})
