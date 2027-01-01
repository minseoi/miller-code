// 알림이나 주소로 화면에 바로 들어오면 그 아래 쌓인 화면이 없어 머리의 뒤로가기가 사라진다.
// 그럴 때는 위 단계 화면(카드 → 보드 → 작업 공간 → 첫 화면)으로 가는 뒤로가기를 대신 둔다.
import { type Href, router, useNavigation } from 'expo-router'
import { Pressable } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useColors } from '../theme'

function UpButton({ href }: { href: Href }) {
  const color = useColors()
  return (
    <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace(href))} hitSlop={12} accessibilityRole="button" accessibilityLabel="뒤로" style={{ paddingHorizontal: 8 }}>
      <Svg width={24} height={24} viewBox="0 0 24 24">
        <Path d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" stroke={color.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </Svg>
    </Pressable>
  )
}

// Stack.Screen options에 펼쳐 넣는다. 돌아갈 화면이 있으면 아무것도 바꾸지 않는다.
// 막 쌓인 화면은 첫 그리기 때 canGoBack()이 아직 false라 이 버튼이 붙을 수 있다. 그래서 누를 때 다시 보고,
// 돌아갈 화면이 있으면 뒤로 간다(replace로 첫 화면을 열면 첫 화면이 두 겹 쌓여 첫 화면에도 뒤로가기가 생겼다).
export function useUpOptions(href: Href) {
  const navigation = useNavigation()
  return navigation.canGoBack() ? {} : { headerLeft: () => <UpButton href={href} /> }
}

export const spaceName = (space: string) => space.slice(space.replace(/\/+$/, '').lastIndexOf('/') + 1) || space
