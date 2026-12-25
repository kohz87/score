import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { agentOf, testCard, TestBoard } from '../board-test-server.ts'
import { agent, cardWith, openBoards } from '../boards-test-helpers.tsx'
import { actsOfTab } from '../use-board.ts'
import { asksOfTab } from './board-ask.ts'
import { TestChats } from './board-test-chats.ts'

let board: TestBoard
beforeEach(() => {
  window.sessionStorage.clear()
  window.localStorage.clear()
  actsOfTab.clear()
  asksOfTab.clear()
  board = new TestBoard()
  board.act({ type: 'add', item: testCard({ text: 'Draft notes' }) })
  board.act({ type: 'add', item: testCard({ x: 340, text: 'Push release' }) }, agentOf('designer'))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const BOTH = { drawers: ['builder', 'designer'] }
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'What to draw' })
const write = (value: string) => fireEvent.change(field(), { target: { value } })
const ready = (name = 'designer') => screen.findByRole('button', { name: `Ask ${name}` })
const canvas = () => screen.getByRole('application')
async function choose(what: RegExp, row: string | RegExp) {
  fireEvent.click(button(what))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: row }))
}
const REPLY = { author: { kind: 'agent' as const, agentId: 'designer' } }
const text = (words: string) => [{ kind: 'text' as const, text: words }]

test('an ask goes into the chat this board has with the agent, which is made once', async () => {
  const { chats } = await openBoards([board])
  await ready()
  write('Add the steps after launch')
  fireEvent.keyDown(field(), { key: 'Enter' })
  await waitFor(() => expect(field().value).toBe(''))
  expect(chats.asked.map(({ path, body }) => ({ path, body }))).toEqual([
    { path: 'POST /api/boards/board-1/chats', body: { agentId: 'designer' } },
    {
      path: 'POST /api/rooms/chat-board-1-designer/messages',
      body: {
        text: "On the board 'Release 2.4 plan' (`board-1`): Add the steps after launch",
        to: ['designer'],
        // The page's own part: a board named after Telegram isn't the person asking for it (decision 231).
        given: "On the board 'Release 2.4 plan' (`board-1`): ",
      },
    },
  ])
  expect(await screen.findByText('Asked designer.')).toBeDefined()
  write('And one more')
  fireEvent.click(button('Ask designer'))
  await waitFor(() => expect(chats.asked).toHaveLength(3))
  expect(chats.asked[2]!.path).toBe('POST /api/rooms/chat-board-1-designer/messages')
})

test('whoever was asked last comes first; one that may not draw stands there with the way to its switch', async () => {
  const agents = [agent('builder'), agent('designer'), agent('reviewer')]
  const stage = await openBoards([board], { agents, ...BOTH })
  await ready('builder')
  write('Kept')
  fireEvent.click(button(/^Agent: builder/))
  const menu = screen.getByRole('menu', { name: 'Which agent' })
  expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(2)
  const link = within(menu).getByRole('menuitem', { name: /reviewer.*Turn on drawing/ })
  expect(link.getAttribute('href')).toBe('/b/agents/reviewer#agent-score-access')
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'designer' }))
  await ready('designer')
  expect(field().value).toBe('Kept')
  expect(stage.chats.asked).toEqual([])
  stage.unmount()
  await openBoards([board], { agents, ...BOTH })
  await ready('designer')
})

test('while it is being read whether the one asked last may draw, no other agent takes the place', async () => {
  window.localStorage.setItem('score.boards.asked', 'designer')
  let answer = () => {}
  const waits = { '/api/agents/designer/mcp': new Promise<void>((resolve) => (answer = resolve)) }
  await openBoards([board], { ...BOTH, waits })
  await act(async () => {})
  expect(await screen.findByText('Looking for agents that may draw…')).toBeDefined()
  expect(screen.queryByRole('button', { name: /^Ask (builder|designer)$/ })).toBeNull()
  await act(async () => answer())
  await ready('designer')
})

test('nobody to ask, or nobody who may draw: one plain sentence', async () => {
  let stage = await openBoards([board], { agents: [] })
  expect(await screen.findByText(/There is no agent to ask yet/)).toBeDefined()
  stage.unmount()
  stage = await openBoards([board], { agents: [agent('builder')], drawers: [] })
  const link = await screen.findByRole('link', { name: 'Turn on drawing' })
  expect(link.getAttribute('href')).toBe('/b/agents/builder#agent-score-access')
  stage.unmount()
  await openBoards([board], { drawers: [] })
  await screen.findByText(/No agent may draw yet/)
  fireEvent.click(button('Choose an agent'))
  expect(screen.getAllByRole('menuitem', { name: /Turn on drawing/ })).toHaveLength(2)
  expect(screen.queryByRole('textbox', { name: 'What to draw' })).toBeNull()
})

test('the model is chosen for the chat of this board; its own comes first and brings it back', async () => {
  const chats = new TestChats()
  await openBoards([board], { chats })
  await ready()
  write('Kept')
  fireEvent.click(button(/^designer on this board: Its own model/))
  const menu = await screen.findByRole('menu', { name: 'Model for designer' })
  const rows = within(menu).getAllByRole('menuitemradio')
  expect(rows[0]!.textContent).toMatch(/^As the agent has it/)
  expect(rows[0]!.getAttribute('aria-checked')).toBe('true')
  expect(menu.textContent).not.toContain('/model')
  // Looking changes nothing, and its own needs no chat.
  fireEvent.click(rows[0]!)
  await act(async () => {})
  expect(chats.asked).toEqual([])
  fireEvent.click(button(/^designer on this board/))
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'dee' } })
  await waitFor(() =>
    expect(
      within(screen.getByRole('menu', { name: 'Model for designer' })).getAllByRole(
        'menuitemradio',
      ),
    ).toHaveLength(2),
  )
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^deep/ }))
  await screen.findByRole('button', { name: /^designer on this board: deep/ })
  expect(chats.asked.map(({ path }) => path)).toEqual([
    'POST /api/boards/board-1/chats',
    'PUT /api/rooms/chat-board-1-designer/models/designer',
  ])
  await choose(/^designer on this board: deep/, /^high/)
  await screen.findByRole('button', { name: /^designer on this board: deep · high/ })
  fireEvent.click(button(/^designer on this board/))
  // The first of the two is the model's, the other the effort's.
  fireEvent.click(
    (await screen.findAllByRole('menuitemradio', { name: /^As the agent has it/ }))[0]!,
  )
  await screen.findByRole('button', { name: /^designer on this board: Its own model · high/ })
  expect(field().value).toBe('Kept')
})

test('while it works there is a line with Stop; then its answer, once, until it is closed', async () => {
  const chats = new TestChats()
  const { room } = chats.chatOf('board-1', board.name, 'designer')
  const stage = await openBoards([board], { chats })
  await ready()
  act(() => void chats.say(room.id, { parts: text('Draw it') }))
  const reply = chats.say(room.id, { ...REPLY, streaming: true })
  expect(await screen.findByText('designer is drawing…')).toBeDefined()
  fireEvent.click(button('Stop'))
  await waitFor(() =>
    expect(chats.asked.at(-1)!.path).toBe(`POST /api/rooms/${room.id}/messages/${reply.id}/stop`),
  )
  const done = { ...reply, streaming: false, parts: text('**Three** steps\n\n- after `launch`') }
  chats.messages.set(room.id, [done])
  stage.tell('message.completed', { messageId: reply.id, roomId: room.id, parts: done.parts })
  expect(await screen.findByText('Three steps after launch')).toBeDefined()
  expect(screen.getByRole('link', { name: 'Open the chat' }).getAttribute('href')).toBe(
    `/b?room=${room.id}`,
  )
  fireEvent.click(button('Close the answer'))
  expect(screen.queryByText('Three steps after launch')).toBeNull()
  stage.unmount()
  await openBoards([board], { chats })
  await ready()
  await act(async () => {})
  expect(screen.queryByText('Three steps after launch')).toBeNull()
})

test('another agent that works on this board has its own line; one that works elsewhere has none', async () => {
  const chats = new TestChats()
  const here = chats.chatOf('board-1', board.name, 'builder').room
  const there = chats.chatOf('board-2', 'Retro', 'builder').room
  for (const { id } of [here, there]) {
    chats.say(id, { author: { kind: 'agent', agentId: 'builder' }, streaming: true })
    chats.busy(id, ['builder'])
  }
  window.localStorage.setItem('score.boards.asked', 'designer')
  await openBoards([board], { chats, ...BOTH })
  await ready('designer')
  expect(await screen.findAllByText('builder is drawing…')).toHaveLength(1)
  fireEvent.click(button('Fold the bar'))
  expect(screen.getAllByText('builder is drawing…')).toHaveLength(1)
})

test('a request of the agent leads to the bell, on a surface no look can hide', async () => {
  const chats = new TestChats()
  const { room } = chats.chatOf('board-1', board.name, 'designer')
  chats.approvals = [
    {
      ...{ id: 'approval-1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
      ...{ actionable: true, linkedTo: null, agentId: 'designer', title: 'Run it', command: 'ls' },
      ...{ cwd: null, description: '', choices: ['once', 'deny'], expiresAt: null },
      ...{ createdAt: '2026-12-24T08:00:00.000Z', decision: null, delivery: 'none' },
      ...{ blocking: null, refs: [{ kind: 'room', roomId: room.id }] },
    },
  ]
  await openBoards([board], { chats })
  const line = (await screen.findByText('designer needs you.')).closest('.board-talk')!
  expect(line.getAttribute('data-protected')).toBe('flex')
  const link = within(line as HTMLElement).getByRole('link', { name: 'Answer' })
  expect(link.getAttribute('href')).toBe('/b/boards?needs')
})

test('folded, the bar is one line with what was typed; that is remembered', async () => {
  const stage = await openBoards([board])
  await ready()
  write('Half a thought')
  fireEvent.click(button('Fold the bar'))
  expect(screen.queryByRole('textbox', { name: 'What to draw' })).toBeNull()
  expect(document.activeElement).toBe(canvas())
  stage.unmount()
  asksOfTab.clear()
  await openBoards([board])
  fireEvent.click(await screen.findByRole('button', { name: 'Half a thought' }))
  expect(field().value).toBe('Half a thought')
  await waitFor(() => expect(document.activeElement).toBe(field()))
})

test('no key in the bar does anything on the board; Escape goes back to it', async () => {
  const stage = await openBoards([board])
  await ready()
  fireEvent.pointerDown(cardWith('Draft notes'), { button: 0, isPrimary: true, pointerId: 1 })
  field().focus()
  for (const key of ['s', 'b', 'f', 'c', 'Delete', 'Backspace', 'ArrowLeft', '.', '?', 'Tab'])
    fireEvent.keyDown(field(), { key })
  fireEvent.keyDown(field(), { key: 'z', ctrlKey: true })
  fireEvent.keyDown(field(), { key: 'a', ctrlKey: true })
  await act(async () => {})
  expect(stage.sent).toEqual([])
  expect(document.querySelector('dialog')).toBeNull()
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
  write('One line')
  fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true })
  expect(stage.chats.asked).toEqual([])
  fireEvent.keyDown(field(), { key: 'Escape' })
  expect(document.activeElement).toBe(canvas())
  expect(field().value).toBe('One line')
})

test('what is chosen on the board goes along as a chip that can be taken off', async () => {
  const { chats } = await openBoards([board])
  await ready()
  act(() => canvas().focus())
  fireEvent.keyDown(canvas(), { key: 'a', ctrlKey: true })
  expect(screen.getByText('About the 2 chosen cards')).toBeDefined()
  write('Tidy these')
  fireEvent.click(button('Ask designer'))
  await waitFor(() => expect(field().value).toBe(''))
  const words = (chats.asked.at(-1)!.body as { text: string }).text
  for (const [id, { text }] of board.copy.items) {
    expect(words).toContain(`\`${id}\``)
    expect(words).toContain(JSON.stringify(text))
  }
  fireEvent.click(button('Not about the chosen cards'))
  write('Something new')
  fireEvent.click(button('Ask designer'))
  await waitFor(() => expect(field().value).toBe(''))
  expect((chats.asked.at(-1)!.body as { text: string }).text).toMatch(/: Something new$/)
  fireEvent.pointerDown(cardWith('Draft notes'), { button: 0, isPrimary: true, pointerId: 1 })
  fireEvent.pointerUp(window, { button: 0, isPrimary: true, pointerId: 1 })
  expect(await screen.findByText('About the chosen card')).toBeDefined()
})

test('an ask that didn’t arrive stays in the field and is asked once when it is tried again', async () => {
  const { chats } = await openBoards([board])
  await ready()
  write('Add the steps')
  chats.fail = ['cut']
  fireEvent.click(button('Ask designer'))
  expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t ask designer. Try again.')
  chats.chatOf('board-1', board.name, 'designer')
  chats.fail = ['cut']
  fireEvent.click(button('Ask designer'))
  await waitFor(() => expect(chats.asked).toHaveLength(2))
  await screen.findByRole('alert')
  expect(field().value).toBe('Add the steps')
  fireEvent.click(button('Ask designer'))
  await waitFor(() => expect(field().value).toBe(''))
  const [, first, second] = chats.asked
  expect(second!.key).toBe(first!.key)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('what is typed while an ask is on its way, and on another board, is not lost', async () => {
  const other = new TestBoard('board-2', 'Retro')
  const { chats } = await openBoards([board, other])
  await ready()
  let open = () => {}
  chats.gate = new Promise((resolve) => (open = resolve))
  write('First')
  fireEvent.click(button('Ask designer'))
  write('First and the next')
  const select = screen.getByRole('combobox', { name: 'Board' })
  fireEvent.change(select, { target: { value: 'board-2' } })
  await ready()
  expect(field().value).toBe('')
  write('For the other')
  await act(async () => open())
  expect(field().value).toBe('For the other')
  fireEvent.change(select, { target: { value: 'board-1' } })
  await waitFor(() => expect(field().value).toBe('and the next'))
})

test('an ask still in the bar of a board that somebody deletes can be read', async () => {
  const boards = [board, new TestBoard('board-2', 'Retro')]
  const stage = await openBoards(boards)
  await ready()
  write('Not asked yet')
  boards.shift()
  stage.tell('board.upserted', { id: 'board-1', name: board.name, deleted: true })
  expect(await screen.findByText('Not asked yet', { selector: '.board-unsaved' })).toBeDefined()
})
