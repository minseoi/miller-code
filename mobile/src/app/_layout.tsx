import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useColors } from '../theme'

export default function Layout() {
  const color = useColors()
  return (
    <>
      <StatusBar style={color.bg === '#ffffff' ? 'dark' : 'light'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: color.bar },
          headerTintColor: color.text,
          contentStyle: { backgroundColor: color.bg },
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
    </>
  )
}
