// 목록 화면의 공통 부품(Orca 모바일 앱의 목록 짜임을 따랐다).
// grouped 바탕 위에 모서리 14(radius.lg)의 card 묶음을 얹고, 묶음 제목은 바깥 위에 작은 회색 글씨로 단다.
// 줄은 [아이콘 칸] 제목·부제 [오른쪽] [›] 순서이고 높이는 44 이상이다.
import { type ComponentRef, type ReactNode, createContext, forwardRef, useContext, useEffect, useState } from 'react'
import { AccessibilityInfo, Animated, Platform, Pressable, type PressableProps, StyleSheet, Text, View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import { type Colors, font, radius, size, useColors, useStyles } from '../theme'

const HAIRLINE = Platform.OS === 'web' ? 0.5 : StyleSheet.hairlineWidth

// separate: 줄을 한 묶음에 붙이지 않고 한 장씩 떨어진 카드로 둔다(세션·작업 카드 목록).
const Separate = createContext(false)

export function ListSection({ title, titleColor, right, footer, separate, children }: { title?: ReactNode; titleColor?: string; right?: ReactNode; footer?: ReactNode; separate?: boolean; children: ReactNode }) {
  const styles = useStyles(makeStyles)
  return (
    <View style={styles.section}>
      {(title !== undefined || right) && (
        <View style={styles.header}>
          <Text style={[styles.headerText, titleColor ? { color: titleColor } : null]} numberOfLines={1}>{title}</Text>
          {right}
        </View>
      )}
      {/* 줄마다 위에 구분선을 긋고, 첫 줄의 선은 묶음 위로 밀어 올려 가린다. 줄이 여러 컴포넌트에서 와도 선이 맞는다. */}
      {separate
        ? <Separate.Provider value><View style={styles.stack}>{children}</View></Separate.Provider>
        : <View style={styles.card}><View style={styles.inner}>{children}</View></View>}
      {!!footer && <Text style={styles.footer}>{footer}</Text>}
    </View>
  )
}

type RowProps = Omit<PressableProps, 'style' | 'children'> & {
  title: ReactNode
  subtitle?: ReactNode
  left?: ReactNode
  right?: ReactNode
  chevron?: boolean
  dim?: boolean
  titleLines?: number
  subtitleLines?: number
  children?: ReactNode
}

// Link asChild 안에서도 쓰도록 ref와 남는 속성(onPress 등)을 Pressable로 넘긴다.
export const ListRow = forwardRef<ComponentRef<typeof Pressable>, RowProps>(function ListRow({ title, subtitle, left, right, chevron = true, dim, titleLines = 2, subtitleLines = 2, children, ...press }, ref) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const pressable = !!(press.onPress || press.onLongPress || (press as { href?: string }).href)
  const separate = useContext(Separate)
  return (
    <Pressable ref={ref} {...press} disabled={press.disabled ?? !pressable} style={({ pressed }) => [styles.row, separate && styles.single, pressed && pressable && (separate ? { opacity: 0.7 } : { backgroundColor: color.fill })]}>
      {!separate && <View style={styles.separator} />}
      {left}
      <View style={styles.body}>
        <Text style={[styles.title, dim && { color: color.muted }]} numberOfLines={titleLines}>{title}</Text>
        {/* 부제는 글자면 회색 두 줄, 컴포넌트(컴퓨터 이름과 점 같은)면 그대로 놓는다. */}
        {typeof subtitle === 'string' || typeof subtitle === 'number' ? <Text style={styles.subtitle} numberOfLines={subtitleLines}>{subtitle}</Text> : subtitle}
        {children}
      </View>
      {right}
      {chevron && pressable && <Chevron color={color.muted} />}
    </Pressable>
  )
})

export type StatusKind = 'decision' | 'done' | 'working' | 'plain'

// 상태는 둥근 라벨 하나: 결정 필요는 옅은 주황, 완료는 옅은 초록, 나머지는 옅은 회색.
export function StatusLabel({ kind, children }: { kind: StatusKind; children: ReactNode }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const [bg, fg] = kind === 'decision' ? [color.accentSoft, color.accentText] : kind === 'done' ? [color.doneSoft, color.done] : [color.fill, kind === 'working' ? color.text : color.muted]
  return <Text style={[styles.label, { backgroundColor: bg, color: fg }]} numberOfLines={1}>{children}</Text>
}

// 줄 왼쪽의 36 아이콘 칸.
export function Tile({ children, tint }: { children: ReactNode; tint?: string }) {
  const styles = useStyles(makeStyles)
  return <View style={[styles.tile, tint ? { backgroundColor: tint } : null]}>{children}</View>
}

// 머리의 둥근 아이콘 버튼.
export const RoundButton = forwardRef<ComponentRef<typeof Pressable>, Omit<PressableProps, 'style'> & { label: string; children: ReactNode }>(function RoundButton({ label, children, ...press }, ref) {
  const styles = useStyles(makeStyles)
  return (
    <Pressable ref={ref} {...press} hitSlop={6} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.round, pressed && { opacity: 0.6 }]}>
      {children}
    </Pressable>
  )
})

// 둥근 알약 버튼(＋ 세션 같은 작은 동작).
// primary는 그 화면의 주 동작 하나에만 준다(강조색).
export function Pill({ label, onPress, on, disabled, primary, accessibilityLabel }: { label: string; onPress: () => void; on?: boolean; disabled?: boolean; primary?: boolean; accessibilityLabel?: string }) {
  const styles = useStyles(makeStyles)
  const color = useColors()
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={accessibilityLabel} style={({ pressed }) => [styles.pill, on && { backgroundColor: color.text }, primary && { backgroundColor: color.accent }, disabled && { backgroundColor: color.fill }, pressed && { opacity: 0.6 }]}>
      <Text style={[styles.pillText, on && { color: color.grouped }, primary && { color: color.onAccent }, disabled && { color: color.gutter }]}>{label}</Text>
    </Pressable>
  )
}

export const Dot = ({ color, size = 7 }: { color: string; size?: number }) => <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />

const line = { fill: 'none', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
export const Chevron = ({ color }: { color: string }) => <Svg width={16} height={16} viewBox="0 0 24 24"><Path d="M9 5l7 7-7 7" stroke={color} {...line} strokeWidth={2.2} /></Svg>
export const FolderIcon = ({ color }: { color: string }) => <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" stroke={color} {...line} /></Svg>
export const PlusIcon = ({ color, size = 20 }: { color: string; size?: number }) => <Svg width={size} height={size} viewBox="0 0 24 24"><Path d="M12 5v14M5 12h14" stroke={color} {...line} strokeWidth={2} /></Svg>
// 톱니바퀴(Heroicons cog-6-tooth, outline). 전에는 빛살 모양이라 해처럼 보였다.
export const GearIcon = ({ color }: { color: string }) => (
  <Svg width={22} height={22} viewBox="0 0 24 24">
    <Path d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" stroke={color} fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" stroke={color} fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
)
export const MoreIcon = ({ color }: { color: string }) => (
  <Svg width={20} height={20} viewBox="0 0 24 24">{[5, 12, 19].map((x) => <Circle key={x} cx={x} cy={12} r={1.6} fill={color} />)}</Svg>
)

// 기기의 '동작 줄이기'가 켜져 있으면 true. 켜져 있으면 움직임 없이 바로 바꾼다.
export function useReducedMotion() {
  const [still, setStill] = useState(false)
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setStill, () => {})
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setStill)
    return () => sub.remove()
  }, [])
  return still
}

// 켜짐·꺼짐 스위치(풍차 스위치): 아이폰 스위치 크기, 켜면 강조색. small은 묶음 제목 옆 칩 안에 넣는 크기.
// onChange가 없으면 그림만 그린다(감싼 Pressable이 누름을 받을 때).
export function Toggle({ value, onChange, small, disabled, label }: { value: boolean; onChange?: (value: boolean) => void; small?: boolean; disabled?: boolean; label?: string }) {
  const color = useColors()
  const [w, h, k] = small ? [36, 22, 18] : [51, 31, 27]
  const [x] = useState(() => new Animated.Value(value ? 1 : 0))
  const still = useReducedMotion()
  useEffect(() => { Animated.timing(x, { toValue: value ? 1 : 0, duration: still ? 0 : 180, useNativeDriver: Platform.OS !== 'web' }).start() }, [value, x, still])
  const track = (
    <View style={{ width: w, height: h, borderRadius: h / 2, padding: 2, backgroundColor: value ? color.accent : color.gutter, opacity: disabled ? 0.45 : 1 }}>
      <Animated.View style={{ width: k, height: k, borderRadius: k / 2, backgroundColor: '#ffffff', boxShadow: '0px 2px 6px rgba(0, 0, 0, 0.18)', transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, w - k - 4] }) }] }} />
    </View>
  )
  if (!onChange) return track
  return (
    <Pressable onPress={() => onChange(!value)} disabled={disabled} hitSlop={8} accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value, disabled }}>
      {track}
    </Pressable>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  section: { marginHorizontal: 16, marginBottom: 24 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 20, paddingHorizontal: 16, marginBottom: 8 },
  headerText: { flex: 1, fontSize: font.meta, fontWeight: '600', color: color.muted },
  card: { borderRadius: radius.lg, overflow: 'hidden', backgroundColor: color.card },
  inner: { marginTop: -HAIRLINE },
  stack: { gap: 8 },
  single: { borderRadius: radius.lg, backgroundColor: color.card, boxShadow: '0 1px 2px rgba(60, 40, 20, 0.08)' },
  footer: { paddingHorizontal: 16, paddingTop: 8, fontSize: font.meta, lineHeight: 18, color: color.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: size.lg, paddingVertical: 12, paddingHorizontal: 16 },
  separator: { position: 'absolute', top: 0, left: 16, right: 0, height: HAIRLINE, backgroundColor: color.sep },
  body: { flex: 1, minWidth: 0, gap: 1 },
  // 웹에서 한국어 제목이 단어 가운데서 끊기지 않게 한다
  title: { fontSize: font.body, lineHeight: 22, color: color.text, ...(Platform.OS === 'web' ? ({ wordBreak: 'keep-all' } as object) : null) },
  subtitle: { fontSize: font.meta, lineHeight: 18, color: color.muted },
  label: { flexShrink: 0, height: size.badge, lineHeight: size.badge, paddingHorizontal: 7, borderRadius: size.badge / 2, overflow: 'hidden', fontSize: font.caption, fontWeight: '600' },
  tile: { width: 36, height: 36, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: color.fill },
  // 머리 오른쪽 끝에 붙지 않게 왼쪽 뒤로 가기 버튼과 같은 여백(16)을 둔다. 배경 원은 두지 않는다(Orca 머리처럼 아이콘만).
  round: { width: 36, height: 36, marginRight: 8, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  pill: { height: size.md, justifyContent: 'center', paddingHorizontal: 12, borderRadius: radius.full, backgroundColor: color.fill },
  pillText: { fontSize: font.body, fontWeight: '600', color: color.text },
})
