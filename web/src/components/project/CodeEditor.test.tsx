import { EditorView } from '@codemirror/view'
import { render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

// The shared setup swaps the editor for a textarea. These tests are about the real one.
vi.unmock('@/components/project/CodeEditor')
const { default: CodeEditor } = await vi.importActual<typeof import('./CodeEditor')>('./CodeEditor')

function mount(path: string, content: string) {
  const onChange = vi.fn<(content: string) => void>()
  const view = render(<CodeEditor path={path} content={content} disabled={false} onChange={onChange} />)
  const show = (nextPath: string, nextContent: string, disabled = false) =>
    view.rerender(<CodeEditor path={nextPath} content={nextContent} disabled={disabled} onChange={onChange} />)
  const editor = () => {
    const found = EditorView.findFromDOM(view.container.querySelector<HTMLElement>('.cm-editor') ?? document.body)
    if (!found) throw new Error('no editor on the page')
    return found
  }
  const type = (text: string) => editor().dispatch({ changes: { from: editor().state.doc.length, insert: text } })
  return { onChange, show, editor, type }
}

test('reports what is typed and names the file for screen readers', () => {
  const { onChange, editor, type } = mount('src/motor.h', 'int a;')
  expect(editor().contentDOM).toHaveAttribute('aria-label', 'Code in src/motor.h')
  type('\nint b;')
  expect(onChange).toHaveBeenLastCalledWith('int a;\nint b;')
})

test('a render that has not caught up with the typing does not undo it', () => {
  const { show, editor, type } = mount('a.ino', 'int a;')
  type(' // typed')
  const afterTyping = editor().state
  show('a.ino', 'int a;')
  expect(editor().state).toBe(afterTyping)
  show('a.ino', 'int a; // typed')
  expect(editor().state).toBe(afterTyping)
})

test('text replaced from outside, such as by a discard, is shown', () => {
  const { show, editor, type } = mount('a.ino', 'int a;')
  type(' // typed')
  show('a.ino', 'int a; // typed')
  show('a.ino', 'int a;')
  expect(editor().state.doc.toString()).toBe('int a;')
})

test('each file keeps its own text and undo history while switching between them', () => {
  const { show, editor, type } = mount('a.ino', 'int a;')
  type('!')
  const stateOfA = editor().state
  show('b.h', 'int b;')
  expect(editor().state.doc.toString()).toBe('int b;')
  expect(editor().contentDOM).toHaveAttribute('aria-label', 'Code in b.h')
  show('a.ino', 'int a;!')
  expect(editor().state).toBe(stateOfA)
})

test('line breaks from a Windows file do not count as a change', () => {
  const { onChange, show, editor } = mount('a.ino', 'one\r\ntwo')
  const first = editor().state
  show('a.ino', 'one\r\ntwo')
  expect(editor().state).toBe(first)
  expect(onChange).not.toHaveBeenCalled()
})

test('ignores typing while the project is being saved', () => {
  const { onChange, show, editor, type } = mount('a.ino', 'int a;')
  show('a.ino', 'int a;', true)
  type('!')
  expect(editor().state.doc.toString()).toBe('int a;')
  expect(onChange).not.toHaveBeenCalled()
})
