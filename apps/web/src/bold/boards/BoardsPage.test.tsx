import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { agentOf, testCard, TestBoard } from './board-test-server.ts'
import { agent, cardWith, openBoards } from './boards-test-helpers.tsx'
import { actsOfTab } from './use-board.ts'

const DRAFT = testCard({ text: 'Draft notes' })
const PUSH = testCard({ x: 340, text: 'Push release' })
let board: TestBoard

beforeEach(() => {
  window.sessionStorage.clear()
  window.localStorage.clear()
  actsOfTab.clear()
  board = new TestBoard()
  board.act({ type: 'add', item: DRAFT })
  board.act({ type: 'add', item: PUSH }, agentOf('designer'))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// jsdom doesn't open a dialog, so it counts as hidden there; the browser tests see it.
const HIDDEN = { hidden: true }
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const down = (card: HTMLElement) =>
  fireEvent.pointerDown(card, { button: 0, isPrimary: true, pointerId: 1, clientX: 0, clientY: 0 })
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text of the card' })
function type(card: string, text: string) {
  fireEvent.doubleClick(cardWith(card))
  fireEvent.change(field(), { target: { value: text } })
}
const textOf = (id: string) => board.copy.items.get(id)?.text

test('cards show who drew them, with the agent’s mark, and their text as text', async () => {
  const hostile = '<script>alert(1)</script><img src=x onerror=alert(2)>'
  const rtl = 'left \u202Eright\u202C שלום'
  const long = 'x'.repeat(2_000)
  for (const text of [hostile, rtl, long]) board.act({ type: 'add', item: testCard({ text }) })
  await openBoards([board])
  for (const text of [hostile, rtl, long]) {
    const shown = cardWith(text).querySelector('.board-text')!
    expect(shown.textContent).toBe(text)
    expect(shown.childElementCount).toBe(0)
    expect(shown.getAttribute('dir')).toBe('auto')
  }
  expect(document.querySelector('.board-page script, .board-page img')).toBeNull()
  const card = cardWith('Push release')
  expect(within(card).getByText('designer')).toBeDefined()
  expect(card.querySelector('svg.agent-glyph')).not.toBeNull()
})

test('a new card is on the screen at once, by "you", and is sent once', async () => {
  const stage = await openBoards([board])
  press('+ Sticky')
  expect(within(cardWith('New card')).getByText('you')).toBeDefined()
  await waitFor(() => expect(board.copy.items.size).toBe(3))
  expect(stage.sent).toHaveLength(1)
  press('Delete')
  await waitFor(() => expect(board.copy.items.size).toBe(2))
})

test('a new frame opens behind the cards, and just above the frame it is in', async () => {
  await openBoards([board])
  press('+ Frame')
  await waitFor(() => expect(board.copy.items.size).toBe(3))
  const frame = [...board.copy.items.values()].find(({ kind }) => kind === 'frame')!
  const z = (id: string) =>
    Number(document.querySelector<HTMLElement>(`[data-board-item="${id}"]`)!.style.zIndex)
  for (const { id } of [DRAFT, PUSH]) expect(z(frame.id)).toBeLessThan(z(id))
  board.act({ type: 'move', id: frame.id, x: 6_000, y: 0 })
  // An older frame around the place of new cards: the next one lies on it, still under the cards.
  const around = testCard({ kind: 'frame', x: 0, y: 0, w: 4_000, h: 4_000, text: 'Around' })
  board.act({ type: 'add', item: around })
  await waitFor(() => expect(z(around.id)).toBe(1))
  press('+ Frame')
  await waitFor(() => expect(board.copy.items.size).toBe(5))
  const inner = [...board.copy.items.values()].at(-1)!
  expect(z(inner.id)).toBe(2)
  for (const { id } of [frame, DRAFT, PUSH]) expect(z(inner.id)).toBeLessThan(z(id))
})

test('a text is saved when the field is left; Escape gives it up', async () => {
  const stage = await openBoards([board])
  type('Draft notes', 'Something else')
  fireEvent.keyDown(field(), { key: 'Escape' })
  expect(cardWith('Draft notes')).toBeDefined()
  type('Draft notes', 'Final notes')
  fireEvent.blur(field())
  await waitFor(() => expect(textOf(DRAFT.id)).toBe('Final notes'))
  expect(stage.sent).toHaveLength(1)
})

test('somebody else’s text doesn’t touch the field; then both are shown and one is chosen', async () => {
  await openBoards([board])
  type('Draft notes', 'Mine')
  board.act({ type: 'text', id: DRAFT.id, text: 'Theirs', baseRev: 1 })
  expect(field().value).toBe('Mine')
  fireEvent.blur(field())
  const ask = await screen.findByRole('group', { name: 'builder changed this meanwhile' })
  expect(ask.dataset.protected).toBeDefined()
  expect(within(ask).getByText('Mine')).toBeDefined()
  expect(within(ask).getByText('Theirs')).toBeDefined()
  expect(textOf(DRAFT.id)).toBe('Theirs')
  fireEvent.click(within(ask).getByRole('button', { name: 'Keep mine' }))
  await waitFor(() => expect(textOf(DRAFT.id)).toBe('Mine'))
  expect(screen.queryByRole('button', { name: 'Keep mine' })).toBeNull()
})

test('the question stays when the page is left and opened again', async () => {
  const first = await openBoards([board])
  type('Draft notes', 'Mine')
  board.act({ type: 'text', id: DRAFT.id, text: 'Theirs', baseRev: 1 })
  fireEvent.blur(field())
  await screen.findByRole('button', { name: 'Keep theirs' })
  first.unmount()
  await openBoards([board])
  fireEvent.click(await screen.findByRole('button', { name: 'Keep theirs' }))
  expect(cardWith('Theirs')).toBeDefined()
  expect(screen.queryByText('Mine')).toBeNull()
  expect(window.sessionStorage).toHaveLength(0)
})

test('a card deleted while somebody types in it is put back with their text', async () => {
  await openBoards([board])
  type('Draft notes', 'Still needed')
  board.act({ type: 'delete', id: DRAFT.id })
  expect(field().value).toBe('Still needed')
  fireEvent.blur(field())
  await screen.findByText('builder deleted this card. Put it back with your text?')
  press('Put it back')
  await waitFor(() =>
    expect([...board.copy.items.values()].map(({ text }) => text)).toContain('Still needed'),
  )
  expect(board.copy.items.has(DRAFT.id)).toBe(false)
})

test('two clicks connect; an arrow that is there already isn’t drawn twice', async () => {
  const stage = await openBoards([board])
  const lines = () => document.querySelectorAll('.board-lines > line')
  // Its own tab hasn't heard yet that the agent connected the same two cards.
  stage.silent = true
  board.act({ type: 'connect', id: testCard().id, from: DRAFT.id, to: PUSH.id })
  press('→ Connect')
  press('Click the first card')
  expect(screen.getByRole('button', { name: '→ Connect' })).toBeDefined()
  press('→ Connect')
  down(cardWith('Draft notes'))
  expect(screen.getByRole('button', { name: 'Now click the target' })).toBeDefined()
  down(cardWith('Push release'))
  expect(lines()).toHaveLength(1)
  await waitFor(() => expect(stage.sent).toHaveLength(1))
  stage.tell('board.changed', { boardId: board.id, changes: stage.held })
  await waitFor(() => expect(lines()).toHaveLength(1))
  await waitFor(() => expect(window.sessionStorage).toHaveLength(0))
  expect(board.copy.links.size).toBe(1)
})

test('the menu of a card brings it to the front and sends it to the back', async () => {
  await openBoards([board])
  const z = (text: string) => Number(cardWith(text).style.zIndex)
  expect(z('Draft notes')).toBeLessThan(z('Push release'))
  down(cardWith('Draft notes'))
  press('Card menu')
  fireEvent.click(screen.getByText('Bring to front'))
  expect(z('Draft notes')).toBeGreaterThan(z('Push release'))
  await waitFor(() => expect(board.copy.items.get(DRAFT.id)!.layer).toBe(3))
  fireEvent.contextMenu(cardWith('Draft notes'))
  fireEvent.click(screen.getByText('Send to back'))
  expect(z('Draft notes')).toBe(1)
  await waitFor(() => expect(board.copy.items.get(DRAFT.id)!.layer).toBe(-4))
})

test('without a connection the changes wait, are counted, and are sent when it is back', async () => {
  const stage = await openBoards([board])
  stage.cut = true
  press('+ Box')
  press('+ Frame')
  await screen.findByText('Not connected. Your last 2 changes are sent when it is back.')
  stage.cut = false
  await waitFor(() => expect(board.copy.items.size).toBe(4), { timeout: 5_000 })
  await waitFor(() => expect(screen.queryByText(/Not connected/)).toBeNull())
})

test('a board that couldn’t be loaded says so and can be tried again', async () => {
  const stage = await openBoards([], { path: '/b/boards/board-1' })
  expect(await screen.findByText('This board was deleted. Choose another one above.')).toBeDefined()
  stage.unmount()
  await openBoards([])
  expect(await screen.findByText(/No boards yet\. Make one/)).toBeDefined()
})

test('boards are made, renamed and deleted from the select', async () => {
  const other = new TestBoard('board-2', 'Score runtime map')
  const stage = await openBoards([board, other])
  const select = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Board' })
  const names = () => [...select().options].map(({ text }) => text)
  expect(names()).toEqual([
    ...['Release 2.4 plan', 'Score runtime map'],
    ...['New board…', 'Rename…', 'Delete…'],
  ])
  fireEvent.change(select(), { target: { value: ':rename' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Name', ...HIDDEN }), {
    target: { value: ' Plan ' },
  })
  fireEvent.click(screen.getByText('Rename', { selector: 'button' }))
  await waitFor(() => expect(names()[0]).toBe('Plan'))
  fireEvent.change(select(), { target: { value: ':delete' } })
  expect(screen.getByText('Delete “Plan”?')).toBeDefined()
  fireEvent.click(screen.getByText('Delete the board', { selector: 'button' }))
  await waitFor(() => expect(select().value).toBe('board-2'))
  expect(stage.posts.map(({ path }) => path)).toEqual([
    'PATCH /api/boards/board-1',
    'DELETE /api/boards/board-1',
  ])
})

test('an agent is asked by a message in its direct chat; the one asked last comes first', async () => {
  const agents = [agent('builder'), agent('designer'), agent('reviewer')]
  const options = { agents, drawers: ['builder', 'designer'] }
  const stage = await openBoards([board], options)
  const who = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Which agent' })
  expect([...who.options].map(({ text }) => text)).toEqual(['builder', 'designer'])
  fireEvent.change(who, { target: { value: 'designer' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'What to draw' }), {
    target: { value: 'Add the steps after launch' },
  })
  press('Ask designer')
  await waitFor(() => expect(stage.posts).toHaveLength(2))
  expect(stage.posts[1]).toEqual({
    path: 'POST /api/rooms/direct-designer/messages',
    body: {
      ...{ to: ['designer'], jobId: 'chat-1' },
      text: "On the board 'Release 2.4 plan' (`board-1`): Add the steps after launch",
    },
  })
  expect(await screen.findByText(/^Asked designer\./)).toBeDefined()
  stage.unmount()
  await openBoards([board], options)
  expect(await screen.findByRole('button', { name: 'Ask designer' })).toBeDefined()
})

test('when no agent may draw, the panel says what to turn on', async () => {
  await openBoards([board], { drawers: [] })
  const link = await screen.findByRole('link', { name: 'Turn on Score’s tools for an agent first' })
  expect(link.getAttribute('href')).toBe('/b/agents/builder#agent-score-access')
})

test('a list that can’t be read isn’t called empty, neither of agents nor of boards', async () => {
  const broken = new Set(['/api/agents', '/api/boards'])
  await openBoards([board], { path: '/b/boards/board-1', broken })
  expect(await screen.findByText(/which agents may draw/)).toBeDefined()
  expect(screen.queryByText(/Turn on Score’s tools/)).toBeNull()
  expect(screen.queryByText('No boards yet')).toBeNull()
  broken.clear()
  fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }))
  expect(await screen.findByRole('button', { name: 'Ask designer' })).toBeDefined()
})

test('a board that somebody deletes keeps what was typed on the screen, at either address (U2-9i)', async () => {
  for (const path of ['/b/boards', '/b/boards/board-1']) {
    const mine = new TestBoard()
    mine.act({ type: 'add', item: DRAFT })
    const boards = [mine, new TestBoard('board-2', 'Retro')]
    const stage = await openBoards(boards, { path })
    type('Draft notes', 'Typed and not saved')
    boards.shift()
    stage.tell('board.upserted', { id: 'board-1', name: mine.name, deleted: true })
    await waitFor(() => expect(screen.queryByRole('option', { name: mine.name })).toBeNull())
    expect(screen.getByText('Typed and not saved'), path).toBeDefined()
    expect(screen.getByText('This board was deleted. Choose another one above.')).toBeDefined()
    cleanup()
    window.sessionStorage.clear()
  }
})
