import { indentWithTab } from '@codemirror/commands'
import { cpp } from '@codemirror/lang-cpp'
import { json } from '@codemirror/lang-json'
import { python } from '@codemirror/lang-python'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { EditorState, Facet, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { basicSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import { languageForPath } from '@/lib/codeLanguage'

interface CodeEditorProps {
  path: string
  content: string
  disabled: boolean
  onChange: (content: string) => void
}

const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--foreground)', backgroundColor: 'var(--card)', fontSize: '12.5px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: '"Azeret Mono Variable", ui-monospace, monospace', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-gutters': { backgroundColor: 'var(--header)', color: 'var(--muted-foreground)', border: 'none', borderRight: '1px solid var(--border)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--foreground) 5%, transparent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--primary) 28%, transparent)',
  },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'transparent', outline: '1px solid var(--muted-foreground)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--header)', border: '1px solid var(--border)', color: 'var(--muted-foreground)' },
  '.cm-panels': { backgroundColor: 'var(--header)', color: 'var(--foreground)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-textfield': { backgroundColor: 'var(--card)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--foreground)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--card)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--foreground)' },
  '.cm-searchMatch': { backgroundColor: 'var(--warning-surface)', outline: '1px solid var(--warning)' },
  '.cm-tooltip': { backgroundColor: 'var(--popover)', border: '1px solid var(--border)', color: 'var(--popover-foreground)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--primary)', color: 'var(--primary-foreground)' },
})

const highlighting = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword, tags.self], color: 'var(--syntax-keyword)' },
  { tag: [tags.string, tags.character, tags.special(tags.string), tags.escape], color: 'var(--syntax-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--syntax-number)' },
  { tag: tags.comment, color: 'var(--syntax-comment)', fontStyle: 'italic' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--syntax-type)' },
  { tag: [tags.processingInstruction, tags.meta, tags.macroName], color: 'var(--syntax-preprocessor)' },
]))

function languageSupport(path: string): Extension {
  switch (languageForPath(path)) {
    case 'cpp': return cpp()
    case 'python': return python()
    case 'json': return json()
    case 'text': return []
  }
}

// The view's first, bare state has no path.
const filePathOf = Facet.define<string, string>({ combine: (paths) => paths[0] ?? '' })

// CodeMirror keeps line breaks as "\n" whatever the file had.
function withPlainLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

export default function CodeEditor({ path, content, disabled, onChange }: CodeEditorProps) {
  const holder = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const statesByPath = useRef(new Map<string, EditorState>())
  const latest = useRef({ onChange, disabled })
  const lastShown = useRef({ path, text: withPlainLineBreaks(content) })

  useEffect(() => {
    latest.current = { onChange, disabled }
  })

  function createState(filePath: string, text: string): EditorState {
    return EditorState.create({
      doc: text,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        indentUnit.of('  '),
        languageSupport(filePath),
        theme,
        highlighting,
        filePathOf.of(filePath),
        EditorView.contentAttributes.of({ 'aria-label': `Code in ${filePath}` }),
        EditorState.changeFilter.of(() => !latest.current.disabled),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) latest.current.onChange(update.state.doc.toString())
        }),
      ],
    })
  }

  useEffect(() => {
    if (!holder.current) return
    const editor = new EditorView({ parent: holder.current })
    view.current = editor
    return () => {
      editor.destroy()
      view.current = null
    }
  }, [])

  // No dependency list: text replaced from outside, such as by a discard, must restart the file's undo history.
  useEffect(() => {
    const editor = view.current
    if (!editor) return
    const text = withPlainLineBreaks(content)
    const shownPath = editor.state.facet(filePathOf)
    // A render can arrive before the page has taken in the latest typing. Its text is old, not a replacement.
    const sameAsLastRender = lastShown.current.path === path && lastShown.current.text === text
    lastShown.current = { path, text }
    if (shownPath === path && (sameAsLastRender || editor.state.doc.toString() === text)) return
    if (shownPath !== '' && shownPath !== path) statesByPath.current.set(shownPath, editor.state)
    const kept = statesByPath.current.get(path)
    statesByPath.current.delete(path)
    editor.setState(kept && kept.doc.toString() === text ? kept : createState(path, text))
  })

  return <div ref={holder} className="h-full min-h-64 overflow-hidden" data-disabled={disabled || undefined} />
}
