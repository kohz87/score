import { EditorState } from '@codemirror/state'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { textChange } from './text-change.ts'

const text = fc
  .array(fc.constantFrom('a', 'b', 'ab', '\n', '\r\n', '\r', '# ', '- [ ] ', '😀', '|'), {
    maxLength: 30,
  })
  .map((parts) => parts.join(''))

test('the change turns the editor’s text into the new one, and no change means the same text (property-tested)', () => {
  fc.assert(
    fc.property(text, text, (before, after) => {
      const state = EditorState.create({ doc: before })
      const change = textChange(state.doc.toString(), after)
      const wanted = EditorState.create({ doc: after }).doc.toString()
      const next = change ? state.update({ changes: change }).state.doc.toString() : before
      expect(EditorState.create({ doc: next }).doc.toString()).toBe(wanted)
      expect(change === null).toBe(state.doc.toString() === wanted)
    }),
    { numRuns: 1000 },
  )
})

test('typing in one place changes only that place, so a picture elsewhere is not drawn again', () => {
  const picture = `![x](data:image/png;base64,${'A'.repeat(1000)})`
  expect(textChange(`one\n${picture}\ntwo`, `one!\n${picture}\ntwo`)).toEqual({
    from: 3,
    to: 3,
    insert: '!',
  })
})
