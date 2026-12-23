import type { StreamEvent } from '@score/contract'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { JobBar } from './JobBar.tsx'
import {
  approval,
  cardBoxes,
  renderChat,
  scrolled,
  setCover,
  stub,
  layoutBoxes,
} from './needs-inline-helpers.tsx'
import { agents, disposeRoomTest, makeJob } from './room-test-utils.tsx'

// The ways to a waiting card that is not in view: the job line's "Show what waits", and the panel's own place.

beforeEach(layoutBoxes)
afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('the job line offers "Show what waits" only while a card is out of view, and it goes to the card', async () => {
  stub({ approvals: [approval] })
  renderChat(<JobBar job={makeJob({ id: 'job-1', needsYou: true })} agents={agents} />)
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  const key = card.getAttribute('data-pin-key')!
  const line = screen.getByRole('region', { name: 'Current job' })
  await scrolled()
  expect(within(line).queryByRole('button', { name: 'Show what waits' })).toBeNull()

  cardBoxes[key] = { top: 900, bottom: 1000 }
  await scrolled()
  const link = await within(line).findByRole('button', { name: 'Show what waits' })
  expect(link.getAttribute('data-protected')).toBe('inline-flex')
  fireEvent.click(link)
  expect(document.activeElement).toBe(card)

  cardBoxes[key] = { top: 50, bottom: 150 }
  await scrolled()
  await waitFor(() =>
    expect(within(line).queryByRole('button', { name: 'Show what waits' })).toBeNull(),
  )
})

test('the chip gives way to "Show what waits" only while no other card is out of view', async () => {
  // The second card is of no job at all (docs/bugs/v2.md). Permission requests take turns in one card (RT.U1-20), so it
  // is another kind: starting work is blocked.
  stub({ approvals: [approval], fenced: true })
  renderChat(<JobBar job={makeJob({ id: 'job-1', needsYou: true })} agents={agents} />)
  const ofJob = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  const other = await waitFor(() => {
    const card = document.querySelector('[data-pin-key="global-fence"]')
    expect(card).not.toBeNull()
    return card!
  })
  expect(ofJob.closest('[data-pin-job="job-1"]')).not.toBeNull()
  expect(other.closest('[data-pin-job]')).toBeNull()
  cardBoxes[ofJob.getAttribute('data-pin-key')!] = { top: -200, bottom: -100 }
  cardBoxes[other.getAttribute('data-pin-key')!] = { top: 900, bottom: 1000 }
  await scrolled()
  const link = await screen.findByRole('button', { name: 'Show what waits' })
  await waitFor(() => expect(link.getAttribute('data-covers')).toBe('job'))
  expect(screen.getByRole('button', { name: /2 cards need you/ })).toBeDefined()

  cardBoxes[other.getAttribute('data-pin-key')!] = { top: 200, bottom: 300 }
  await scrolled()
  await waitFor(() => expect(link.getAttribute('data-covers')).toBe('all'))
})

test('a job that asks nothing has no "Show what waits"', async () => {
  stub({ approvals: [approval] })
  renderChat(<JobBar job={makeJob({ id: 'job-1', needsYou: false })} agents={agents} />)
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  cardBoxes[card.getAttribute('data-pin-key')!] = { top: 900, bottom: 1000 }
  await scrolled()
  await screen.findByRole('button', { name: /1 card needs you/ })
  expect(screen.queryByRole('button', { name: 'Show what waits' })).toBeNull()
})

test('while the panel lies over the chat the cards are in the panel, with what was typed and the focus', async () => {
  stub({ approvals: [approval] })
  const cover = document.createElement('div')
  document.body.append(cover)
  renderChat()
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  expect(cover.contains(card)).toBe(false)
  card.focus()
  setCover(cover)
  await waitFor(() => expect(cover.contains(card)).toBe(true))
  expect(document.activeElement).toBe(card)
  setCover(null)
  await waitFor(() =>
    expect(document.getElementById('bold-room-stream')!.contains(card)).toBe(true),
  )
  cover.remove()
})

test('"Show what waits" never goes to another job’s card', async () => {
  stub({ approvals: [approval] })
  renderChat(<JobBar job={makeJob({ id: 'job-2', needsYou: true })} agents={agents} />)
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  cardBoxes[card.getAttribute('data-pin-key')!] = { top: 900, bottom: 1000 }
  await scrolled()
  expect(card.closest('[data-pin-job]')?.getAttribute('data-pin-job')).toBe('job-1')
  const line = screen.getByRole('region', { name: 'Current job' })
  expect(within(line).queryByRole('button', { name: 'Show what waits' })).toBeNull()
})

test('a chat that asks nothing watches nothing', async () => {
  const watched: Node[] = []
  const observe = MutationObserver.prototype.observe
  vi.spyOn(MutationObserver.prototype, 'observe').mockImplementation(function (
    this: MutationObserver,
    node,
    options,
  ) {
    watched.push(node)
    observe.call(this, node, options)
  })
  stub({ approvals: [] })
  renderChat(<JobBar job={makeJob({ id: 'job-1', needsYou: false })} agents={agents} />)
  const stream = document.getElementById('bold-room-stream')!
  await scrolled()
  const before = watched.filter((node) => node === stream).length
  cleanup()
  watched.length = 0
  stub({ approvals: [approval] })
  renderChat(<JobBar job={makeJob({ id: 'job-1', needsYou: true })} agents={agents} />)
  await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  const again = document.getElementById('bold-room-stream')!
  await waitFor(() =>
    expect(watched.filter((node) => node === again).length).toBeGreaterThanOrEqual(before + 2),
  )
})

test('with the panel over the chat, the last card’s focus goes to the panel, not to the box behind it', async () => {
  stub({ approvals: [approval] })
  const panel = document.createElement('aside')
  panel.id = 'bold-side-panel'
  panel.innerHTML = '<button role="tab" tabindex="0">Results</button><div></div>'
  const chat = document.createElement('section')
  chat.setAttribute('inert', '')
  chat.innerHTML = '<div class="bold-room-composer"><textarea></textarea></div>'
  document.body.append(chat, panel)
  const { emit } = renderChat()
  const card = await screen.findByRole('article', { name: /Needs you: May I install a package/ })
  setCover(panel.querySelector('div'))
  await waitFor(() => expect(panel.contains(card)).toBe(true))
  card.focus()
  act(() =>
    emit({
      type: 'approval.updated',
      seq: 9,
      ts: '2026-10-24T09:10:00.000Z',
      data: { ...approval, phase: 'decided', status: 'approved', actionable: false },
    } as unknown as StreamEvent),
  )
  await waitFor(() => expect(document.activeElement).toBe(panel.querySelector('[role="tab"]')))
  chat.remove()
  panel.remove()
})
