// 네트워크로 화면 내용을 받아 오는 동안 보이는 로딩 화면(Orca의 "Opening workspace"를 따랐다).
// 가운데에 도는 표시와 "… 여는 중"을 두고, 호스트에 아직 못 붙었으면 "연결하는 중"과 그 이유를 보인다.
// 작업 공간·세션처럼 들어가는 화면은 바로 보인다. quiet(카드처럼 금방 열려야 하는 화면)는 0.4초 안에 받으면 아무것도 보이지 않는다. 받다가 실패하면 도는 표시 대신 오류를 보인다. 5초마다 다시 받으니 따로 다시 시도 버튼은 두지 않는다.
import { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { useConnection } from '../remote'
import { type Colors, useStyles } from '../theme'

// 화면 가득한 로딩이 떠 있는 동안은 아래 탭 막대도 숨긴다(로딩 중에 다른 탭으로 가지 않게, 화면이 덜 된 채 보이지 않게).
let covers = 0
const listeners = new Set<() => void>()
const changeCovers = (n: number) => { covers += n; listeners.forEach((l) => l()) }
export function useCovered() {
  const [covered, setCovered] = useState(covers > 0)
  useEffect(() => {
    const update = () => setCovered(covers > 0)
    listeners.add(update)
    update()
    return () => { listeners.delete(update) }
  }, [])
  return covered
}

// keepBar: 숨겨 둔 화면 안의 로딩처럼 탭 막대를 가리지 않아야 할 때.
export function Loading({ host, label, error, inline, quiet, keepBar }: { host: string; label: string; error?: string; inline?: boolean; quiet?: boolean; keepBar?: boolean }) {
  const styles = useStyles(makeStyles)
  useEffect(() => {
    if (inline || keepBar) return
    changeCovers(1)
    return () => changeCovers(-1)
  }, [inline, keepBar])
  const color = useStyles((c) => c)
  const conn = useConnection(host)
  // quiet면 금방 끝나는 로딩은 보이지 않게, 잠깐 기다렸다가 보인다. 그동안은 빈 바탕만 둔다.
  const [shown, setShown] = useState(!quiet)
  useEffect(() => {
    if (!quiet) return
    const timer = setTimeout(() => setShown(true), DELAY)
    return () => clearTimeout(timer)
  }, [quiet])
  const failed = conn.connected && !!error
  if (!shown && !failed) return <View style={inline ? styles.inline : styles.fill} />
  const title = !conn.connected ? '연결하는 중' : failed ? '불러오지 못했습니다' : label
  const caption = !conn.connected ? conn.error : failed ? error : ''
  return (
    <View style={[styles.box, inline ? styles.inline : styles.fill]} accessibilityRole="progressbar" accessibilityLabel={title}>
      {/* 도는 표시 자리는 실패해도 비워 두어 글자가 같은 높이에 온다 */}
      <View style={styles.indicator}>{!failed && <ActivityIndicator color={color.muted} />}</View>
      <Text style={styles.label}>{title}</Text>
      {!!caption && <Text style={styles.caption} numberOfLines={3}>{caption}</Text>}
    </View>
  )
}

const DELAY = 400

const makeStyles = (color: Colors) => StyleSheet.create({
  box: { alignItems: 'center', paddingHorizontal: 24 },
  fill: { flex: 1, justifyContent: 'center', paddingBottom: 48 },
  inline: { paddingVertical: 32 },
  indicator: { height: 20, justifyContent: 'center' },
  label: { marginTop: 12, fontSize: 15, color: color.muted, textAlign: 'center' },
  caption: { marginTop: 6, fontSize: 13, color: color.muted, opacity: 0.8, textAlign: 'center' },
})
