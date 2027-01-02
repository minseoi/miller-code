// 카드 결과 같은 마크다운을 React Native 화면으로 그린다(읽기 전용). marked로 나누고 블록마다 View·Text로 바꾼다.
// 제목, 문단, 목록(할 일 포함), 인용, 코드, 표, 구분선과 굵게·기울임·취소선·코드·링크를 그린다. 나머지는 글자 그대로 보인다.
import { type Token, type Tokens, marked } from 'marked'
import { Fragment, type ReactNode, useMemo } from 'react'
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import { type Colors, font, radius, useStyles } from '../theme'

const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, SFMono-Regular, Menlo, monospace' })

export function Markdown({ text }: { text: string }) {
  const styles = useStyles(makeStyles)
  const tokens = useMemo(() => marked.lexer(text), [text])
  return <View style={styles.root}>{blocks(tokens, styles)}</View>
}

type Styles = ReturnType<typeof makeStyles>

function blocks(tokens: Token[], styles: Styles): ReactNode[] {
  return tokens.map((token, i) => <Fragment key={i}>{block(token, styles)}</Fragment>)
}

function block(token: Token, styles: Styles): ReactNode {
  switch (token.type) {
    case 'space':
      return null
    case 'heading':
      return <Text style={[styles.text, styles.heading, token.depth <= 2 && styles.headingBig]} selectable>{inline(token.tokens, styles)}</Text>
    case 'paragraph':
      return <Text style={styles.text} selectable>{inline(token.tokens, styles)}</Text>
    case 'text': // 목록 항목 안의 글
      return <Text style={styles.text} selectable>{token.tokens ? inline(token.tokens, styles) : token.text}</Text>
    case 'list': {
      const list = token as Tokens.List
      const start = typeof list.start === 'number' ? list.start : 1
      return (
        <View style={styles.list}>
          {list.items.map((item, i) => (
            <View key={i} style={styles.item}>
              <Text style={[styles.text, styles.bullet]}>{item.task ? (item.checked ? '☑' : '☐') : list.ordered ? `${start + i}.` : '•'}</Text>
              <View style={styles.itemBody}>{blocks(item.tokens.filter((t) => t.type !== 'checkbox'), styles)}</View>
            </View>
          ))}
        </View>
      )
    }
    case 'blockquote':
      return <View style={styles.quote}>{blocks(token.tokens ?? [], styles)}</View>
    case 'code':
      return (
        <ScrollView horizontal style={styles.codeBlock} contentContainerStyle={styles.codeInner}>
          <Text style={styles.codeText} selectable>{token.text}</Text>
        </ScrollView>
      )
    case 'hr':
      return <View style={styles.hr} />
    case 'table': {
      const table = token as Tokens.Table
      // 열마다 가장 긴 칸에 맞춘 너비를 써서 줄끼리 열이 맞게 한다.
      const widths = table.header.map((_, c) => Math.min(240, Math.max(64, 24 + Math.max(...[table.header, ...table.rows].map((row) => textWidth(row[c]?.text ?? ''))))))
      return (
        <ScrollView horizontal>
          <View style={styles.table}>
            {[table.header, ...table.rows].map((row, r) => (
              <View key={r} style={[styles.row, r === 0 && styles.headRow]}>
                {row.map((cell, c) => <Text key={c} style={[styles.text, styles.cell, { width: widths[c] }, r === 0 && styles.strong]} selectable>{inline(cell.tokens, styles)}</Text>)}
              </View>
            ))}
          </View>
        </ScrollView>
      )
    }
    default:
      return 'raw' in token && token.raw.trim() ? <Text style={styles.text} selectable>{token.raw.trim()}</Text> : null
  }
}

function inline(tokens: Token[] | undefined, styles: Styles): ReactNode[] {
  return (tokens ?? []).map((token, i) => {
    switch (token.type) {
      case 'strong':
        return <Text key={i} style={styles.strong}>{inline(token.tokens, styles)}</Text>
      case 'em':
        return <Text key={i} style={styles.em}>{inline(token.tokens, styles)}</Text>
      case 'del':
        return <Text key={i} style={styles.del}>{inline(token.tokens, styles)}</Text>
      case 'codespan':
        return <Text key={i} style={styles.code}>{unescape(token.text)}</Text>
      case 'link':
        return <Text key={i} style={styles.link} onPress={() => Linking.openURL(token.href).catch(() => {})}>{inline(token.tokens, styles)}</Text>
      case 'br':
        return '\n'
      case 'text':
        return token.tokens ? <Fragment key={i}>{inline(token.tokens, styles)}</Fragment> : unescape(token.text)
      case 'escape':
        return token.text
      default:
        return 'raw' in token ? token.raw : null
    }
  })
}

// 표 칸 너비 어림: 한글 같은 넓은 글자는 15, 나머지는 8.5
const textWidth = (text: string) => [...text].reduce((w, ch) => w + (/[\u1100-\uffdc]/.test(ch) ? 15 : 8.5), 0)

// marked는 인라인 글의 &, <, >, " 를 HTML 엔티티로 바꿔 둔다. 화면에는 원래 글자로 보인다.
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }
const unescape = (text: string) => text.replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m])

const makeStyles = (color: Colors) => StyleSheet.create({
  root: { gap: 10 },
  text: { fontSize: font.body, lineHeight: 24, color: color.text, ...(Platform.OS === 'web' ? ({ wordBreak: 'keep-all' } as object) : null) },
  heading: { fontWeight: '600', marginTop: 4 },
  headingBig: { fontSize: font.heading, lineHeight: 24 },
  strong: { fontWeight: '700' },
  em: { fontStyle: 'italic' },
  del: { textDecorationLine: 'line-through', color: color.muted },
  code: { fontFamily: MONO, fontSize: 13, backgroundColor: color.bar },
  link: { color: color.accentText, textDecorationLine: 'underline' },
  list: { gap: 4 },
  item: { flexDirection: 'row', gap: 6 },
  bullet: { minWidth: 16, color: color.muted },
  itemBody: { flex: 1, gap: 4 },
  quote: { gap: 6, paddingLeft: 10, borderLeftWidth: 3, borderLeftColor: color.line },
  codeBlock: { borderRadius: radius.md, backgroundColor: color.bar },
  codeInner: { padding: 10 },
  codeText: { fontFamily: MONO, fontSize: 13, lineHeight: 19, color: color.text },
  hr: { height: StyleSheet.hairlineWidth, backgroundColor: color.line },
  table: { borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, borderRadius: radius.sm },
  row: { flexDirection: 'row' },
  headRow: { backgroundColor: color.bar },
  cell: { paddingHorizontal: 8, paddingVertical: 5, borderRightWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.line },
})
