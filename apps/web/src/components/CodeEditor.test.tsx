import { EditorView } from '@codemirror/view'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { CodeEditor } from './CodeEditor.tsx'

afterEach(cleanup)
const editor = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
const props = { path: 'a.txt', label: 'Text' }

test('a file with Windows line ends is not a change of its own (NEW U4-7a)', () => {
  const onChange = vi.fn()
  const { rerender } = render(<CodeEditor {...props} value={'a\r\nb\rc\n'} onChange={onChange} />)
  rerender(<CodeEditor {...props} value={'a\r\nb\rc\nd'} onChange={onChange} />)
  onChange.mockClear()
  rerender(<CodeEditor {...props} value={'a\r\nb\nc\r\nd'} onChange={onChange} />)
  expect(onChange).not.toHaveBeenCalled()
  expect(editor().state.doc.toString()).toBe('a\nb\nc\nd')
})

test('without `lines` there are no numbers and long lines wrap; with them a line can be pressed', () => {
  const { unmount } = render(<CodeEditor {...props} value={'a\nb\n'} onChange={vi.fn()} />)
  expect(document.querySelector('.cm-gutters')).toBeNull()
  expect(document.querySelector('.cm-lineWrapping')).not.toBeNull()
  unmount()
  const lines = { marks: new Map([[2, '1 comment']]), onLine: vi.fn(), onCursor: vi.fn() }
  const onSave = vi.fn()
  const shown = (goTo: { line: number } | null) => (
    <CodeEditor {...{ ...props, onSave }} value={'a\nb\nc'} onChange={vi.fn()} lines={{ ...lines, readOnly: false, goTo }} />
  ) // prettier-ignore
  const { rerender } = render(shown(null))
  expect(document.querySelector('.cm-lineWrapping')).toBeNull()
  expect(document.querySelector('.cm-code-marks [title="1 comment"]')).not.toBeNull()
  rerender(shown({ line: 3 }))
  expect(lines.onCursor).toHaveBeenLastCalledWith(3, 1)
  fireEvent.keyDown(editor().contentDOM, { key: 's', ctrlKey: true })
  expect(onSave).toHaveBeenCalledTimes(1)
})

test('a text that changes under the reader keeps the cursor on its line', () => {
  const lines = { marks: new Map(), onLine: vi.fn(), onCursor: vi.fn(), readOnly: false }
  const shown = (value: string) => <CodeEditor {...{ ...props, value, lines }} onChange={vi.fn()} />
  const { rerender } = render(shown('one\ntwo\nthree\n'))
  act(() => editor().dispatch({ selection: { anchor: 5 } }))
  rerender(shown('zero\none\ntwo\nthree\n'))
  const { state } = editor()
  expect(state.doc.lineAt(state.selection.main.head).text).toBe('two')
})
