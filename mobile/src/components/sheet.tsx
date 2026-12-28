// 아래에서 올라오는 메뉴와 이름 입력 창. 웹에서는 Alert가 동작하지 않아 직접 그린다.
import { useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { type Colors, useStyles } from '../theme'

export type MenuItem = { label: string; onPress: () => unknown; danger?: boolean; hidden?: boolean }

export function Menu({ title, items, onClose }: { title?: string; items: MenuItem[] | null; onClose: () => void }) {
  const styles = useStyles(makeStyles)
  return (
    <Modal visible={!!items} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={styles.sheet}>
          {!!title && <Text style={styles.title} numberOfLines={1}>{title}</Text>}
          {items?.filter((item) => !item.hidden).map((item) => (
            <Pressable key={item.label} style={styles.item} onPress={() => { onClose(); item.onPress() }}>
              <Text style={[styles.itemText, item.danger && styles.danger]}>{item.label}</Text>
            </Pressable>
          ))}
          <Pressable style={styles.item} onPress={onClose}><Text style={styles.cancel}>취소</Text></Pressable>
        </View>
      </Pressable>
    </Modal>
  )
}

// submit이 실패하면 오류를 보여 주고 창을 그대로 둔다.
export type PromptRequest = { title: string; value?: string; action?: string; multiline?: boolean; placeholder?: string; submit: (value: string) => Promise<unknown> }

export function Prompt({ request, onClose }: { request: PromptRequest | null; onClose: () => void }) {
  return (
    <Modal visible={!!request} transparent animationType="fade" onRequestClose={onClose}>
      {request && <PromptBody request={request} onClose={onClose} />}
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
  return (
    <Pressable style={styles.backdrop} onPress={onClose}>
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

const makeStyles = (color: Colors) => StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { margin: 10, marginBottom: 24, padding: 8, borderRadius: 14, backgroundColor: color.bar, gap: 2 },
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
})
