// 마크다운 편집기. 소스(CodeMirror)와 리치(Tiptap) 화면이 같은 글을 번갈아 편집한다.
// npm start와 npm install 때 build/editor.js로 묶어 화면에서 MillerCodeEditor로 쓴다.
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { basicSetup, EditorView } from 'codemirror'
import { indentWithTab } from '@codemirror/commands'
import { keymap } from '@codemirror/view'
import { Editor, InputRule } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: '"MesloLGS NF", Menlo, Consolas, monospace', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--accent)' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)' },
  '.cm-gutters': { background: 'none', border: '0', color: 'var(--gutter)' },
  '.cm-activeLine, .cm-activeLineGutter': { background: 'var(--faint)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { background: 'var(--selection)' },
})

const colors = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.heading, color: 'var(--accent)', fontWeight: '600' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--link)' },
  { tag: tags.monospace, color: 'var(--done)' },
  { tag: [tags.processingInstruction, tags.quote, tags.contentSeparator], color: 'var(--muted)' },
]))

// 목록 안에서 [ ]를 쳐도 할 일 목록이 되게 한다. 기본 규칙은 목록 밖의 [ ]만 바꾼다.
const TaskInList = TaskList.extend({
  addInputRules() {
    return [new InputRule({
      find: /^\[([ xX])\]\s$/,
      handler: ({ range, match, chain }) => {
        if (!this.editor.isActive('bulletList')) return null
        chain().deleteRange(range).toggleTaskList().updateAttributes('taskItem', { checked: match[1] !== ' ' }).run()
      },
    })]
  },
})

const extensions = [
  StarterKit.configure({ underline: false, trailingNode: false, link: { openOnClick: false } }), // 밑줄은 마크다운에 없다
  TaskInList, TaskItem.configure({ nested: true }), TableKit, Image.configure({ inline: true }), Markdown,
]

const COMMANDS = {
  h1: (c) => c.toggleHeading({ level: 1 }),
  h2: (c) => c.toggleHeading({ level: 2 }),
  h3: (c) => c.toggleHeading({ level: 3 }),
  bold: (c) => c.toggleBold(),
  italic: (c) => c.toggleItalic(),
  strike: (c) => c.toggleStrike(),
  code: (c) => c.toggleCode(),
  bulletList: (c) => c.toggleBulletList(),
  orderedList: (c) => c.toggleOrderedList(),
  taskList: (c) => c.toggleTaskList(),
  blockquote: (c) => c.toggleBlockquote(),
  codeBlock: (c) => c.toggleCodeBlock(),
  table: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
}

// 리치로 옮겼을 때 사라지는 글자가 있는지 본다. 기호와 목록 번호는 같은 뜻으로 다시 쓰일 수 있어 뺀다.
const letters = (md) => md.replace(/^[\s>]*\d+[.)]\s/gm, '').replace(/&\w+;/g, '').replace(/[^\p{L}\p{N}]/gu, '')

const fits = (md, rich) => !/^---\n|<!--/.test(md) && letters(md) === letters(rich) // 머리말과 주석은 다른 글로 바뀐다

// 읽기 전용으로 그린다. 담지 못하는 내용이 있으면 원문을 그대로 보인다.
export function renderMarkdown(parent, text) {
  const view = new Editor({ element: parent, extensions, editable: false, content: text, contentType: 'markdown' })
  if (fits(text, view.getMarkdown())) return () => view.destroy()
  view.destroy()
  parent.textContent = text
  return () => { parent.textContent = '' }
}

export function createEditor(parent, { text = '', isMarkdown = true, onChange, onSelect }) {
  const sourceBox = parent.appendChild(document.createElement('div'))
  const richBox = parent.appendChild(document.createElement('div'))
  sourceBox.className = 'source'
  richBox.className = 'rich'
  richBox.hidden = true
  let loading = false
  let current = text // null이면 리치에서 고친 뒤 아직 마크다운으로 바꾸지 않은 상태

  const source = new EditorView({
    doc: text,
    parent: sourceBox,
    extensions: [basicSetup, keymap.of([indentWithTab]), isMarkdown ? markdown({ base: markdownLanguage }) : [], EditorView.lineWrapping, theme, colors,
      EditorView.contentAttributes.of({ 'aria-label': '소스' }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || loading) return
        current = source.state.doc.toString()
        onChange()
      })],
  })
  let rich = null
  const createRich = () => {
    rich = new Editor({
      element: richBox,
      extensions,
      editorProps: { attributes: { 'aria-label': '마크다운 리치 편집기' } },
      onUpdate: () => { current = null; onChange() },
      onTransaction: () => onSelect(),
    })
  }
  const load = (box) => {
    if (box === richBox) rich.commands.setContent(getText(), { contentType: 'markdown', emitUpdate: false })
    else {
      loading = true
      source.dispatch({ changes: { from: 0, to: source.state.doc.length, insert: getText() } })
      loading = false
    }
  }
  const isRich = () => !richBox.hidden
  function getText() {
    if (current === null) {
      current = rich.getMarkdown()
      if (current && !current.endsWith('\n')) current += '\n'
    }
    return current
  }

  return {
    element: parent,
    getText,
    isRich,
    setText(value) {
      current = value
      load(isRich() ? richBox : sourceBox)
    },
    // 리치 화면이 담지 못하는 문서면 바꾸지 않고 false를 돌려준다.
    setRich(value) {
      if (value === isRich()) return true
      if (value) {
        if (!rich) createRich()
        load(richBox)
        if (!fits(getText(), rich.getMarkdown())) return false
      } else load(sourceBox)
      richBox.hidden = !value
      sourceBox.hidden = value
      return true
    },
    run: (name) => COMMANDS[name](rich.chain().focus()).run(),
    isActive: (name) => (/^h\d$/.test(name) ? rich.isActive('heading', { level: Number(name[1]) }) : rich.isActive(name)),
    focus: () => (isRich() ? rich.commands.focus() : source.focus()),
    dispose() {
      source.destroy()
      rich?.destroy()
    },
  }
}
