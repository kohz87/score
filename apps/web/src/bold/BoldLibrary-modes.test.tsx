import { EditorView } from '@codemirror/view'
import { undo } from '@codemirror/commands'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { libraryState, mount, pageWidth } from './BoldLibrary-helpers.tsx'

const mode = (name: string) =>
  within(screen.getByRole('group', { name: 'How the note is shown' })).getByRole('button', { name })
const editor = () =>
  EditorView.findFromDOM(document.querySelector<HTMLElement>('.kn-edit-area .cm-editor')!)!
const formatted = () => screen.getByRole('region', { name: /, formatted$/ })
const ready = () => screen.findByLabelText('Contents of Decisions/Event cursors.md')

test('a wide page opens a note split: plain Markdown left, how it reads right, following the typing', async () => {
  pageWidth(1300)
  mount()
  await ready()
  expect(mode('Split').getAttribute('aria-pressed')).toBe('true')
  expect(document.querySelector('.kn-edit-area .cm-editor.cm-source')).not.toBeNull()
  expect(formatted().querySelector('.cm-lp-h1')?.textContent).toBe('Event cursors')
  act(() => editor().dispatch({ changes: { from: 2, insert: 'All ' } }))
  await waitFor(() =>
    expect(formatted().querySelector('.cm-lp-h1')?.textContent).toBe('All Event cursors'),
  )
  // Source has nothing to say here: the left half is always plain.
  fireEvent.click(screen.getByRole('button', { name: 'More formatting' }))
  const tools = screen.getByRole('region', { name: 'Editor' })
  expect(within(tools).queryByRole('button', { name: 'Source' })).toBeNull()
  fireEvent.click(mode('Edit'))
  expect(within(tools).getByRole('button', { name: 'Source' })).toBeDefined()
})

test('changing the mode keeps the text, the caret and undo, and is remembered on this device', async () => {
  pageWidth(1300)
  mount()
  await ready()
  const view = editor()
  const before = view.state.doc.toString()
  act(() => view.dispatch({ changes: { from: 2, insert: 'My ' }, selection: { anchor: 5 } }))
  for (const name of ['Read', 'Edit', 'Split', 'Read', 'Split']) {
    fireEvent.click(mode(name))
    expect(mode(name).getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem('score.knowledge.mode')).toBe(name.toLowerCase())
    // Read has no tools: nothing can be changed there.
    expect(screen.queryByRole('toolbar', { name: 'Formatting' }) === null).toBe(name === 'Read')
  }
  expect(editor()).toBe(view)
  expect(view.state.doc.toString()).toBe(before.replace('Event', 'My Event'))
  expect(view.state.selection.main.head).toBe(5)
  act(() => void undo(view))
  expect(view.state.doc.toString()).toBe(before)
})

test('any order of modes and typing keeps the text and the caret, and the formatted half follows (property-tested)', async () => {
  pageWidth(1300)
  mount()
  await ready()
  const view = editor()
  const step = fc.oneof(
    fc.constantFrom('Edit', 'Split', 'Read'),
    fc.record({ at: fc.nat(), text: fc.constantFrom('a', '\n', '**b** ', '- [ ] c\n') }),
  )
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 8 }), (steps) => {
      for (const next of steps) {
        const before = view.state.doc.toString()
        const caret = view.state.selection.main.head
        if (typeof next === 'string') {
          fireEvent.click(mode(next))
          expect(view.state.doc.toString()).toBe(before)
          expect(view.state.selection.main.head).toBe(caret)
        } else {
          const at = next.at % (before.length + 1)
          act(() =>
            view.dispatch({
              changes: { from: at, insert: next.text },
              selection: { anchor: at + next.text.length },
            }),
          )
        }
        expect(editor()).toBe(view)
        const shown = document.querySelector<HTMLElement>('.kn-read .cm-editor')
        if (shown)
          expect(EditorView.findFromDOM(shown)!.state.doc.toString()).toBe(
            view.state.doc.toString(),
          )
      }
    }),
    { numRuns: 25 },
  )
})

test('without room for two columns Split falls back to Edit but stays the choice', async () => {
  localStorage.setItem('score.knowledge.mode', 'split')
  mount()
  await ready()
  expect(screen.queryByRole('button', { name: 'Split' })).toBeNull()
  expect(mode('Edit').getAttribute('aria-pressed')).toBe('true')
  expect(localStorage.getItem('score.knowledge.mode')).toBe('split')
})

const hit = (over: Record<string, unknown>) => ({
  messageId: 'm1',
  roomId: 'r1',
  roomName: 'Team room',
  jobId: 'j1',
  author: { kind: 'you' },
  createdAt: '2026-10-24T09:00:00.000Z',
  snippet: 'read [[[[Event]] [[cursors]]]] first',
  ...over,
})

test('Used in lists the chats that link the note, one row for each chat, and not a mere mention', async () => {
  libraryState.messageHits = {
    'Event cursors': [
      hit({}),
      hit({ messageId: 'm2', createdAt: '2026-10-25T09:00:00.000Z' }),
      hit({
        messageId: 'm3',
        roomId: 'r2',
        roomName: 'Chatter',
        snippet: 'an [[Event]] [[cursors]] idea',
      }),
    ],
  }
  pageWidth(1300)
  mount()
  const card = (await screen.findByRole('heading', { name: 'Used in' })).closest('section')!
  const link = await within(card).findByRole('link', { name: 'Team room' })
  expect(link.getAttribute('href')).toContain('m2')
  expect(within(card).getAllByRole('listitem')).toHaveLength(1)
  expect(within(card).queryByText('Chatter')).toBeNull()
})

test('Used in says so when no chat links the note', async () => {
  pageWidth(1300)
  mount()
  expect(await screen.findByText('No chat links this note yet.')).toBeDefined()
})
