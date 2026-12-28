// 설정 첫 화면: 기능별 목록(Orca 모바일 앱의 설정 짜임을 따랐다). 누르면 각 화면으로 들어간다.
import { Link, Stack } from 'expo-router'
import { Platform, ScrollView, StyleSheet, Text } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { ListRow, ListSection, Tile } from '../../components/list'
import { usePush } from '../../push'
import { useHosts } from '../../remote'
import { type Colors, THEMES, useColors, useStyles, useThemeSetting } from '../../theme'
import { bottomInset } from '../../safe-area'

// Heroicons 2(MIT) 선 아이콘
const icon = (d: string) => function Icon({ color }: { color: string }) {
  return <Svg width={20} height={20} viewBox="0 0 24 24" fill="none"><Path d={d} stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" /></Svg>
}
const ComputerIcon = icon('M9 17.25v1.007a3 3 0 0 1-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0 1 15 18.257V17.25m6-12V15a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 15V5.25m18 0A2.25 2.25 0 0 0 18.75 3H5.25A2.25 2.25 0 0 0 3 5.25m18 0V12a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 12V5.25')
const BellIcon = icon('M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0')
const SwatchIcon = icon('M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z')
const SparkIcon = icon('M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09Z')
const InfoIcon = icon('m11.25 11.25.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z')

const version = () => (Platform.OS === 'web' && typeof document !== 'undefined' ? document.querySelector<HTMLMetaElement>('meta[name="miller-version"]')?.content : undefined) ?? '개발판'

export default function Settings() {
  const styles = useStyles(makeStyles)
  const color = useColors()
  const hosts = useHosts()
  const { state } = usePush(hosts)
  const theme = useThemeSetting()
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: '설정' }} />
      <ListSection title="연결">
        <Link href="/settings/hosts" asChild>
          <ListRow title="컴퓨터" subtitle={hosts.length ? `${hosts.length}대` : '없음'} left={<Tile><ComputerIcon color={color.text} /></Tile>} />
        </Link>
        <Link href="/settings/claude" asChild>
          <ListRow title="Claude 계정" subtitle="컴퓨터별 계정과 남은 사용 한도" left={<Tile><SparkIcon color={color.text} /></Tile>} />
        </Link>
      </ListSection>
      <ListSection title="앱">
        <Link href="/settings/notifications" asChild>
          <ListRow title="알림" subtitle={state === 'on' ? '켜짐' : state === 'off' ? '꺼짐' : state === 'loading' ? '' : '사용할 수 없음'} left={<Tile><BellIcon color={color.text} /></Tile>} />
        </Link>
        <Link href="/settings/theme" asChild>
          <ListRow title="테마" subtitle={THEMES.find(([value]) => value === theme)?.[1]} left={<Tile><SwatchIcon color={color.text} /></Tile>} />
        </Link>
      </ListSection>
      <ListSection title="정보">
        <ListRow title="버전" right={<VersionText />} left={<Tile><InfoIcon color={color.text} /></Tile>} chevron={false} />
        <Link href="/settings/diagnostics" asChild>
          <ListRow title="진단 기록" subtitle="문제를 알려 줄 때 복사해 붙여 넣으세요" left={<Tile><InfoIcon color={color.text} /></Tile>} />
        </Link>
      </ListSection>
    </ScrollView>
  )
}

function VersionText() {
  const styles = useStyles(makeStyles)
  return <Text style={styles.value}>{version()}</Text>
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { paddingTop: 16, paddingBottom: bottomInset(32) },
  value: { fontSize: 15, color: color.muted },
})
