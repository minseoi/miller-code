// 작업 공간의 파일. 폴더를 눌러 들어가고, 파일을 누르면 내용을 본다. 고치기는 데스크톱에서 한다.
import { Link } from 'expo-router'
import { useState } from 'react'
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { type Entry, useRemote } from '../remote'
import { type Colors, useStyles } from '../theme'

export function Files({ space }: { space: string }) {
  const styles = useStyles(makeStyles)
  const [dir, setDir] = useState('')
  const { data, error } = useRemote<Record<string, Entry[]>>('files', space, [dir])
  const entries = data?.[dir]
  const parts = dir ? dir.split('/') : []
  const join = (name: string) => (dir ? `${dir}/${name}` : name)

  return (
    <FlatList
      data={entries ?? []}
      keyExtractor={(e) => e.name}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={styles.crumbs}>
          <Pressable onPress={() => setDir('')}><Text style={[styles.crumb, !dir && styles.here]}>작업 공간</Text></Pressable>
          {parts.map((part, i) => (
            <Pressable key={i} onPress={() => setDir(parts.slice(0, i + 1).join('/'))}>
              <Text style={[styles.crumb, i === parts.length - 1 && styles.here]}>/ {part}</Text>
            </Pressable>
          ))}
        </View>
      }
      ListEmptyComponent={<Text style={styles.muted}>{error || (entries ? '비어 있습니다' : '읽는 중…')}</Text>}
      renderItem={({ item }) => item.dir
        ? (
            <Pressable style={styles.row} onPress={() => setDir(join(item.name))}>
              <Text style={styles.icon}>▸</Text><Text style={styles.name} numberOfLines={1}>{item.name}</Text>
            </Pressable>
          )
        : (
            <Link href={{ pathname: '/file', params: { space, path: join(item.name) } }} asChild>
              <Pressable style={styles.row}>
                <Text style={styles.icon}> </Text><Text style={styles.name} numberOfLines={1}>{item.name}</Text>
              </Pressable>
            </Link>
          )}
    />
  )
}

const makeStyles = (color: Colors) => StyleSheet.create({
  list: { padding: 12, gap: 2 },
  crumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, paddingBottom: 8 },
  crumb: { fontSize: 14, color: color.muted },
  here: { color: color.text, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 11, paddingHorizontal: 10, borderRadius: 8, backgroundColor: color.bar },
  icon: { width: 12, fontSize: 13, color: color.muted },
  name: { flex: 1, fontSize: 15, color: color.text },
  muted: { padding: 16, color: color.muted, textAlign: 'center' },
})
