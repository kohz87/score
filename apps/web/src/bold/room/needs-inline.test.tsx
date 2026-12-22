import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  approval,
  cardBoxes,
  messages,
  renderChat,
  scrolled,
  scrollIntoView,
  stub,
  layoutBoxes,
} from './needs-inline-helpers.tsx'
import { disposeRoomTest, makeMessage } from './room-test-utils.tsx'

beforeEach(layoutBoxes)
afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function slotOf(element: HTMLElement) {
  return element.closest<HTMLElement>('[data-needs-slot]')?.dataset.needsSlot
}

test('an approval card sits right after the message that asked, inside the conversation', async () => {
  stub({ approvals: [approval] })
  renderChat()
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  await waitFor(() => expect(slotOf(card)).toBe('after:m-2'))
  expect(card.getAttribute('data-protected')).toBe('flex')
  const asked = document.getElementById('message-m-2')!
  const next = document.getElementById('message-m-3')!
  expect(asked.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(card.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  // The pinned strip is gone.
  expect(document.querySelector('.bold-pins')).toBeNull()
  expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull()
})

test('a card with no message of its own goes to the end of its topic’s run', async () => {
  stub({ exchange: true })
  renderChat()
  const card = await screen.findByRole('article', { name: /The exchange used its turns/ })
  await waitFor(() => expect(slotOf(card)).toBe('topic:job-2'))
  const last = document.getElementById('message-m-4')!
  expect(last.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('a card with no anchor goes to the end of the conversation', async () => {
  stub({ fenced: true })
  renderChat()
  const card = await screen.findByRole('article', { name: /Starting work is blocked/ })
  expect(slotOf(card)).toBe('end')
  const last = document.getElementById('message-m-4')!
  expect(last.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('an approval whose message is not loaded falls back to the end of the conversation', async () => {
  stub({ approvals: [{ ...approval, id: 'approval-9', title: 'Another approval' }] })
  renderChat()
  const card = await screen.findByRole('article', { name: /Needs you: Another approval/ })
  expect(slotOf(card)).toBe('end')
})

// The jump chip measures real boxes; jsdom has none, so the test hands out the boxes.

test('the jump chip shows only while a card is out of view, says which way, and takes you to it', async () => {
  stub({ approvals: [approval] })
  renderChat()
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  const key = card.getAttribute('data-pin-key')!

  // In view: no chip.
  await scrolled()
  expect(screen.queryByRole('button', { name: /need.* you/i })).toBeNull()

  // Scrolled out of view below: "1 needs you ↓", protected.
  cardBoxes[key] = { top: 900, bottom: 1000 }
  await scrolled()
  const chip = await screen.findByRole('button', { name: /1 card needs you, below/ })
  expect(chip.textContent).toBe('1 needs you ↓')
  expect(chip.getAttribute('data-protected')).toBe('inline-flex')

  fireEvent.click(chip)
  expect(scrollIntoView).toHaveBeenCalled()
  expect(document.activeElement).toBe(card)

  // Above the view: the arrow turns round.
  cardBoxes[key] = { top: -300, bottom: -200 }
  await scrolled()
  expect((await screen.findByRole('button', { name: /above/ })).textContent).toBe('1 needs you ↑')

  // Back in view: the chip goes.
  cardBoxes[key] = { top: 50, bottom: 150 }
  await scrolled()
  await waitFor(() => expect(screen.queryByRole('button', { name: /need.* you/i })).toBeNull())
})

test('with two cards out of view the chip counts both and leads to the nearest', async () => {
  stub({ approvals: [approval], fenced: true })
  renderChat()
  const approvalCard = await screen.findByRole('article', { name: /Needs you: May I install/ })
  const fence = await screen.findByRole('article', { name: /Starting work is blocked/ })
  cardBoxes[approvalCard.getAttribute('data-pin-key')!] = { top: -900, bottom: -800 }
  cardBoxes[fence.getAttribute('data-pin-key')!] = { top: 450, bottom: 600 }
  await scrolled()
  const chip = await screen.findByRole('button', { name: /2 cards need you, below/ })
  expect(chip.textContent).toBe('2 need you ↓')
  fireEvent.click(chip)
  expect(document.activeElement).toBe(fence)
})

test('a card with no size (hidden) is neither counted nor a place to jump to', async () => {
  stub({ approvals: [approval], fenced: true })
  renderChat()
  const approvalCard = await screen.findByRole('article', { name: /Needs you: May I install/ })
  const fence = await screen.findByRole('article', { name: /Starting work is blocked/ })
  cardBoxes[approvalCard.getAttribute('data-pin-key')!] = { top: 900, bottom: 1000 }
  cardBoxes[fence.getAttribute('data-pin-key')!] = { top: 450, bottom: 450 }
  await scrolled()
  const chip = await screen.findByRole('button', { name: /1 card needs you, below/ })
  expect(chip.textContent).toBe('1 needs you ↓')
  fireEvent.click(chip)
  expect(document.activeElement).toBe(approvalCard)
})

const chipRow = () => document.querySelector('.bold-needs-chip-row')

test('the chip has a row of its own outside the conversation, kept while a card waits, chip or not', async () => {
  stub({ approvals: [approval] })
  renderChat()
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  const key = card.getAttribute('data-pin-key')!
  const stream = document.getElementById('bold-room-stream')!
  await scrolled()
  // 3.24.0 review: the room is kept while a card waits, so the chip can't switch itself on and off by taking it.
  await waitFor(() => expect(chipRow()).not.toBeNull())
  expect(stream.contains(chipRow())).toBe(false)
  expect(screen.queryByRole('button', { name: /need.* you/i })).toBeNull()

  cardBoxes[key] = { top: 300, bottom: 460 }
  await scrolled()
  const chip = await screen.findByRole('button', { name: /1 card needs you, below/ })
  expect(chipRow()?.contains(chip)).toBe(true)
  expect(stream.contains(chip)).toBe(false)

  cardBoxes[key] = { top: 200, bottom: 300 }
  await scrolled()
  await waitFor(() => expect(screen.queryByRole('button', { name: /need.* you/i })).toBeNull())
  expect(chipRow()).not.toBeNull()
})

test('the chip’s row is gone once no card waits', async () => {
  stub({ approvals: [] })
  renderChat()
  await waitFor(() => expect(document.getElementById('bold-room-stream')).not.toBeNull())
  await scrolled()
  expect(chipRow()).toBeNull()
})

test('the card’s wrapper is protected so no look can hide it', async () => {
  stub({ approvals: [approval] })
  renderChat()
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  const host = card.closest<HTMLElement>('.bold-needs-host')!
  expect(host.getAttribute('data-protected')).toBe('block')
})

// The chip's row takes height from the stream with no change inside it (follow-end never sees it):
// a reader at the end stays at the end, one who scrolled up is not moved.
test.each([
  ['stays at the end', 1000, true],
  ['is left where they are when scrolled up', 100, false],
])('a reader who %s when the room for the chip is made', async (_name, startTop, follows) => {
  stub({ approvals: [approval] })
  renderChat()
  const stream = document.getElementById('bold-room-stream')!
  let top = startTop
  Object.defineProperty(stream, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (v) => (top = v),
  })
  Object.defineProperty(stream, 'scrollHeight', { configurable: true, get: () => 1400 })
  Object.defineProperty(stream, 'clientHeight', { configurable: true, get: () => 400 })
  await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  await waitFor(() => expect(chipRow()).not.toBeNull())
  expect(top).toBe(follows ? 1400 : startTop)
})

test('a message that only points at its card draws no words, and the card stays in its place', async () => {
  const only = makeMessage({
    id: 'm-5',
    jobId: 'job-1',
    author: { kind: 'agent', agentId: 'builder' },
    createdAt: '2026-10-24T08:00:00.000Z',
    parts: [{ kind: 'approval', approvalId: 'approval-1' }],
  })
  // First in the list: the card is placed after the first message that carries its approval.
  messages.unshift(only)
  try {
    stub({ approvals: [approval] })
    renderChat()
    const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
    // The card is drawn after the message that asked, inside its block, not at the end of the conversation.
    await waitFor(() => {
      const place = document.querySelector('[data-message-id="m-5"]')
      expect(place?.className).toContain('bold-message--pointer')
      expect(place?.contains(card)).toBe(true)
      expect(place?.querySelector('.chat-message')).toBeNull()
    })
    expect(screen.queryByText('Waiting in Needs you')).toBeNull()
  } finally {
    messages.shift()
  }
})
