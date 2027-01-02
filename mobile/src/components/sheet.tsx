// 화면 가운데에 뜨는 메뉴와 입력 창. 시스템 창(Alert·confirm) 대신 직접 그린다.
import { type ComponentProps, useEffect, useState } from 'react'
import { Modal as RNModal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useVisibleArea } from './keyboard'
import { type Colors, font, radius, size, useStyles } from '../theme'

// 창이 사라지는 동안(fade) 내용이 먼저 비면 빈 틀만 잠깐 보인다. 닫히는 동안은 마지막 내용을 그대로 그린다.
function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value)
  if (value && value !== last) setLast(value)
  return value ?? last
}

// 회색 막을 상단 상태 표시줄까지 덮는다. 라이트에서는 iOS가 그 띠를 페이지 밖에 theme-color로 그려서
// 페이지의 막이 닿지 않는다. 창이 떠 있는 동안 theme-color를 막을 씌운 색으로 바꿨다가 닫으면 되돌린다.
const DIM = 0.45 // 아래 backdrop의 검정 비율과 같게
let openCount = 0
let original: string | null = null
const dimmed = (hex: string) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const ch = (shift: number) => Math.round(((n >> shift) & 255) * (1 - DIM)).toString(16).padStart(2, '0')
  return `#${ch(16)}${ch(8)}${ch(0)}`
}
function useDimStatusBar(visible: boolean) {
  useEffect(() => {
    if (Platform.OS !== 'web' || !visible) return
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (!meta) return
    if (openCount++ === 0) {
      original = meta.content
      meta.content = dimmed(original)
    }
    return () => {
      if (--openCount === 0 && original !== null) meta.content = original
    }
  }, [visible])
}
export function Modal(props: ComponentProps<typeof RNModal>) {
  useDimStatusBar(!!props.visible)
  return <RNModal {...props} />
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
  const area = useVisibleArea()
  return (
    <Pressable style={[styles.backdrop, { paddingTop: 20 + area.top, paddingBottom: 20 + area.bottom }]} onPress={onClose}>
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

// 고를 것이 많을 때: 위에 검색칸, 아래에 묶음별 목록. 맨 위 '＋ 새로 만들기'를 누르면 이름을 받아 만든다.
// 검색어와 같은 이름이 없으면 '‘검색어’ 만들기'도 바로 보인다.
export type PickItem = { key: string; label: string; group: string; checked?: boolean }
export function SearchPicker({ open, title, items, placeholder, createLabel, onPick, onCreate, onClose }: {
  open: boolean; title: string; items: PickItem[]; placeholder: string; createLabel: string
  onPick: (item: PickItem) => Promise<unknown>; onCreate: (name: string) => Promise<unknown>; onClose: () => void
}) {
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      {open && <SearchPickerBody title={title} items={items} placeholder={placeholder} createLabel={createLabel} onPick={onPick} onCreate={onCreate} onClose={onClose} />}
    </Modal>
  )
}

function SearchPickerBody({ title, items, placeholder, createLabel, onPick, onCreate, onClose }: {
  title: string; items: PickItem[]; placeholder: string; createLabel: string
  onPick: (item: PickItem) => Promise<unknown>; onCreate: (name: string) => Promise<unknown>; onClose: () => void
}) {
  const styles = useStyles(makeStyles)
  const color = useStyles((c) => c)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false) // 새로 만들기: 검색칸이 이름 칸이 된다
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const area = useVisibleArea()
  const q = query.trim()
  const shown = creating ? [] : items.filter((item) => item.label.toLowerCase().includes(q.toLowerCase()))
  const groups = [...new Set(shown.map((item) => item.group))]
  const exists = items.some((item) => item.label === q)
  const act = async (job: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await job()
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const create = () => q && act(() => onCreate(q))
  return (
    <Pressable style={[styles.backdrop, { paddingTop: 20 + area.top, paddingBottom: 20 + area.bottom }]} onPress={onClose}>
      <Pressable style={[styles.sheet, styles.picker]} onPress={() => {}}>
        <Text style={styles.title}>{creating ? createLabel : title}</Text>
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={(text) => { setQuery(text); setError('') }}
          onSubmitEditing={creating ? create : undefined}
          placeholder={creating ? '이름' : placeholder}
          placeholderTextColor={color.muted}
          autoCorrect={false}
          autoCapitalize="none"
          autoFocus={creating}
          returnKeyType={creating ? 'done' : 'search'}
        />
        {!!error && <Text style={styles.error}>{error}</Text>}
        {creating
          ? (
              <View style={styles.buttons}>
                <Pressable style={styles.button} onPress={() => { setCreating(false); setError('') }}><Text style={styles.cancel}>뒤로</Text></Pressable>
                <Pressable style={[styles.button, styles.primary, (!q || busy) && { opacity: 0.4 }]} disabled={!q || busy} onPress={create}>
                  <Text style={styles.primaryText}>{busy ? '만드는 중…' : '만들기'}</Text>
                </Pressable>
              </View>
            )
          : (
              <ScrollView style={styles.pickList} keyboardShouldPersistTaps="handled">
                <Pressable style={styles.item} onPress={() => (q && !exists ? create() : setCreating(true))}>
                  <Text style={[styles.itemText, { color: color.accentText }]} numberOfLines={1}>{q && !exists ? `＋ ‘${q}’ ${createLabel}` : `＋ ${createLabel}`}</Text>
                </Pressable>
                {groups.map((group) => (
                  <View key={group}>
                    <Text style={styles.group}>{group}</Text>
                    {shown.filter((item) => item.group === group).map((item) => (
                      <Pressable key={item.key} style={({ pressed }) => [styles.item, styles.pickRow, pressed && { backgroundColor: color.fill }]} disabled={busy || item.checked} onPress={() => act(() => onPick(item))}>
                        <Text style={[styles.itemText, { flex: 1 }, item.checked && { fontWeight: '600' }]} numberOfLines={1}>{item.label}</Text>
                        {item.checked && <Text style={styles.check}>✓</Text>}
                      </Pressable>
                    ))}
                  </View>
                ))}
                {!shown.length && !!q && <Text style={styles.empty}>‘{q}’와 맞는 것이 없습니다</Text>}
              </ScrollView>
            )}
        {busy && !creating && <Text style={styles.empty}>바꾸는 중…</Text>}
      </Pressable>
    </Pressable>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  // 가운데에 띄운다. 키보드가 뜨면 아래 여백(paddingBottom)만큼 위로 비켜 남은 영역의 가운데에 온다.
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { width: '100%', maxWidth: 400, padding: 8, borderRadius: radius.xl, backgroundColor: color.bar, gap: 2 },
  title: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, fontSize: 13, fontWeight: '600', color: color.muted },
  item: { minHeight: size.lg, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md },
  itemText: { fontSize: 16, color: color.text },
  danger: { color: color.error },
  cancel: { fontSize: 16, color: color.muted, textAlign: 'center' },
  input: { margin: 8, height: size.lg, paddingHorizontal: 12, fontSize: font.body, color: color.text, borderRadius: radius.md, borderWidth: 1, borderColor: color.line, backgroundColor: color.bg },
  area: { minHeight: 120, maxHeight: 260 },
  picker: { maxHeight: '80%' },
  pickList: { flexGrow: 0 },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  group: { paddingHorizontal: 12, paddingTop: 10, paddingBottom: 2, fontSize: 12, fontWeight: '600', color: color.muted },
  check: { fontSize: 16, fontWeight: '600', color: color.accentText },
  empty: { paddingHorizontal: 12, paddingVertical: 10, fontSize: font.meta, color: color.muted },
  error: { marginHorizontal: 12, color: color.error },
  buttons: { flexDirection: 'row', gap: 8, padding: 8 },
  button: { flex: 1, height: size.lg, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  primary: { backgroundColor: color.accent },
  primaryText: { fontSize: font.body, fontWeight: '600', color: color.onAccent },
  message: { paddingHorizontal: 12, paddingTop: 14, paddingBottom: 8, fontSize: 16, lineHeight: 23, color: color.text },
  secondary: { backgroundColor: color.fill },
  secondaryText: { fontSize: font.body, fontWeight: '600', color: color.text },
  dangerButton: { backgroundColor: color.error },
  dangerText: { fontSize: font.body, fontWeight: '600', color: '#fff' },
})
