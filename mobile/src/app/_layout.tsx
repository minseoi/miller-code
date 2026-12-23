import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { applySafeArea } from '../safe-area'
import { useColors } from '../theme'

export default function Layout() {
  const color = useColors()
  useEffect(() => applySafeArea(color), [color])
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
