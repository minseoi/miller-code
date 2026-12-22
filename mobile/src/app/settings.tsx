// 설정: 테마
import { Stack } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { type Colors, THEMES, setTheme, useStyles, useThemeSetting } from '../theme'

export default function Settings() {
  const styles = useStyles(makeStyles)
  const current = useThemeSetting()
  return (
    <View style={styles.page}>
      <Stack.Screen options={{ title: '설정' }} />
      <Text style={styles.heading}>테마</Text>
      <View style={styles.group}>
        {THEMES.map(([value, label]) => (
          <Pressable key={value} style={styles.row} onPress={() => setTheme(value)} accessibilityRole="radio" accessibilityState={{ checked: current === value }}>
            <Text style={styles.text}>{label}</Text>
            {current === value && <Text style={styles.check}>✓</Text>}
          </Pressable>
        ))}
      </View>
    </View>
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  page: { padding: 16, gap: 8 },
  heading: { paddingHorizontal: 4, fontSize: 13, fontWeight: '600', color: color.muted },
  group: { borderRadius: 10, overflow: 'hidden', backgroundColor: color.bar },
  row: { flexDirection: 'row', justifyContent: 'space-between', padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.line },
  text: { fontSize: 16, color: color.text },
  check: { fontSize: 16, color: color.accent },
})
