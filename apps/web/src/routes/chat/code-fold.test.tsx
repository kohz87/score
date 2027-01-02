import type { Message } from '@score/contract'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { button } from '../../bold/providers/providers-test-utils.tsx'
import { agents, makeMessage, renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { codeFolds, lineOfHit } from './code-fold.ts'
import { Markdown } from './Markdown.tsx'
import { MessageItem } from './MessageItem.tsx'

afterEach(cleanup)

const code = (lines: number, word = 'line') =>
  Array.from({ length: lines }, (_, i) => `${word} ${i + 1};`).join('\n')
const fence = (text: string) => `\`\`\`ts\n${text}\n\`\`\``
/** What is kept is kept for the whole file: each test has messages of its own. */
let last = 0
const newId = () => `fold-${++last}`
const item = (id: string, text: string, over: Partial<Message> = {}) => (
  <MessageItem
    message={makeMessage({
      ...{ id, author: { kind: 'agent', agentId: 'builder', name: 'builder' } },
      ...{ parts: [{ kind: 'text', text }], ...over },
    })}
    agents={agents}
  />
)
const blocks = (view: { container: HTMLElement }) => [...view.container.querySelectorAll('pre')]
const folds = (view: { container: HTMLElement }) =>
  blocks(view).map((pre) => pre.dataset.folded ?? null)

test('more than 16 lines fold, 16 never do; the button says how many there are and stays under the finger', () => {
  const view = renderInRoom(item(newId(), `${fence(code(16))}\n\n${fence(code(17))}`))
  expect(folds(view)).toEqual([null, 'start'])
  const toggle = button('Show all 17 lines')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(toggle.getAttribute('aria-controls')).toBe(blocks(view)[1]!.id)
  toggle.focus()
  fireEvent.click(toggle)
  expect(folds(view)).toEqual([null, null])
  expect(button('Show less')).toBe(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(toggle)
  fireEvent.click(toggle)
  expect(folds(view)).toEqual([null, 'start'])
})

test('open or folded is kept for each block, also when the chat is left and opened again', () => {
  const id = newId()
  const text = `${fence(code(20))}\n\n${fence(code(30))}`
  const before = renderInRoom(item(id, text))
  fireEvent.click(button('Show all 30 lines'))
  before.unmount()
  const after = renderInRoom(item(id, text))
  expect(folds(after)).toEqual(['start', null])
  after.unmount()
  expect(folds(renderInRoom(item(newId(), text)))).toEqual(['start', 'start'])
})

test('while it is written a block shows its last lines, and the first ones once its fence is closed', () => {
  const id = newId()
  const open = `${fence(code(20))}\n\n\`\`\`ts\n${code(30)}`
  const view = renderInRoom(item(id, open, { streaming: true }))
  // The one before it is done.
  expect(folds(view)).toEqual(['start', 'end'])
  expect(button('Writing · 30 lines, show all').getAttribute('aria-expanded')).toBe('false')
  view.unmount()
  const closed = renderInRoom(item(id, `${open}\n\`\`\``, { streaming: true }))
  expect(folds(closed)).toEqual(['start', 'start'])
  closed.unmount()
  // Not the end of the block: such a line is part of the code.
  const inside = renderInRoom(item(id, `${open}\n    \`\`\``, { streaming: true }))
  expect(folds(inside)).toEqual(['start', 'end'])
  inside.unmount()
  expect(folds(renderInRoom(item(id, open)))).toEqual(['start', 'start'])
})

test('a preview takes the place of the code, which is found as it was left', () => {
  // A few lines are no whole page, so nothing is drawn at once (decision 284).
  const html = `<ul>\n${code(20, '<li/>')}\n</ul>`
  const view = renderInRoom(item(newId(), `\`\`\`html\n${html}\n\`\`\``))
  fireEvent.click(button('Show all 22 lines'))
  fireEvent.click(button('Preview'))
  expect(blocks(view)).toHaveLength(0)
  expect(screen.queryByRole('button', { name: /^Show / })).toBeNull()
  fireEvent.click(button('Code'))
  expect(folds(view)).toEqual([null])
  expect(blocks(view)[0]!.textContent).toBe(html)
})

test('code outside of a chat stays as it is', () => {
  expect(folds(renderInRoom(<Markdown text={fence(code(80))} />))).toEqual([null])
  expect(screen.queryByRole('button', { name: /lines/ })).toBeNull()
})

test('a search result opens the block that folds it away, and no other', () => {
  const id = newId()
  const text = `The needle is in the code.\n\n${fence(code(20, 'other'))}\n\n${fence(code(40))}`
  const view = renderInRoom(item(id, text))
  // In the words above, though the code has a line 30 too.
  act(() => codeFolds.seek(id, 'The [[needle]] is in the code.\n\n```ts\nother 1;…'))
  expect(folds(view)).toEqual(['start', 'start'])
  // In one of the ten lines that are seen.
  act(() => codeFolds.seek(id, '…1;\n[[line]] 2;…'))
  expect(folds(view)).toEqual(['start', 'start'])
  act(() => codeFolds.seek('another-message', '…29;\n[[line]] [[30]];\nline…'))
  expect(folds(view)).toEqual(['start', 'start'])
  act(() => codeFolds.seek(id, '…29;\n[[line]] [[30]];\nline…'))
  expect(folds(view)).toEqual(['start', null])
  expect(view.container.querySelectorAll('[data-hit]')).toHaveLength(1)
  // Folded again by the person, it stays so.
  fireEvent.click(button('Show less'))
  view.unmount()
  const after = renderInRoom(item(id, text))
  expect(folds(after)).toEqual(['start', 'start'])
  after.unmount()
  // Opened before the message is drawn, as from another chat.
  const next = newId()
  codeFolds.seek(next, '[[line]] [[30]];')
  expect(folds(renderInRoom(item(next, text)))).toEqual(['start', null])
})

test('the line of a search result is found though code has brackets and the words are cut', () => {
  const text = 'const a = b[c[0]]\n  if (a) {\n    run(a, b)\n  }'
  expect(lineOfHit(text, '…= b[c[[[0]]]]\n  if…')).toBe(0)
  expect(lineOfHit(text, '…{\n    [[run]](a…')).toBe(2)
  expect(lineOfHit(text, 'Please [[run]](a, b)')).toBeNull()
  expect(lineOfHit(text, 'no marks at all')).toBeNull()
})
