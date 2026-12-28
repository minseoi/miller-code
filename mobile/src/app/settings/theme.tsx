// 설정 › 테마
import { Stack } from 'expo-router'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { THEMES, setTheme, useStyles, useThemeSetting } from '../../theme'
import { makeStyles } from '../../components/settings-style'

export default function Theme() {
  const styles = useStyles(makeStyles)
  const current = useThemeSetting()
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Stack.Screen options={{ title: '테마' }} />
      <View style={styles.group}>
        {THEMES.map(([value, label]) => (
          <Pressable key={value} style={styles.row} onPress={() => setTheme(value)} accessibilityRole="radio" accessibilityState={{ checked: current === value }}>
            <Text style={styles.text}>{label}</Text>
            {current === value && <Text style={styles.check}>✓</Text>}
          </Pressable>
        ))}
      </View>
    </ScrollView>
  )
}
