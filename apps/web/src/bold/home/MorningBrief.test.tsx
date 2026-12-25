import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { hereZone } from '../rules/looking-words.ts'
import { emit, openApp } from './home-test-helpers.tsx'
import { greeting } from './brief-words.ts'
import { brief, looking, lookOn, lookServer, suggestion } from './looking-test-helpers.ts'

// U5-1ai, U5-1ah: the morning brief and the suggestions on Home (RT.U5-1, step C).

const GREETING = /^Good (morning|afternoon|evening)$/
const line = (id: string, text: string, link: string | null = '/b/tasks') => ({
  ...{ id, text, link, agentId: 'builder', over: false, count: 1 },
})
const full = () =>
  brief({
    opening: 'Have a look at the notes.',
    waits: [line('w1', 'builder asks to run a command'), { ...line('w2', 'Old ask'), over: true }],
    failed: [line('f1', 'The nightly copy failed')],
    done: [line('d1', 'Release notes')],
    today: [
      { time: '09:30', text: 'Team call', link: 'https://x.test/a', minutes: 30, meeting: true },
      { time: null, text: 'Pay the bill', link: '/b/tasks', minutes: null, meeting: false },
    ],
    more: { waits: 3, failed: 0, done: 0, today: 0 },
    missing: ['Your calendar couldn’t be read.'],
  })
const names = (root: HTMLElement) =>
  within(root)
    .getAllByRole('heading')
    .map(({ textContent }) => textContent)

test('U5-1ai: one message with its parts in order, a line for what is missing, and links where they lead', async () => {
  lookServer.main = looking({ today: full(), suggestions: [suggestion('s1')] })
  openApp('/b/home')
  const block = await screen.findByRole('region', { name: GREETING })
  expect(block.getAttribute('data-protected')).toBe('block')
  expect(names(block)).toEqual([
    ...[greeting(Date.now(), hereZone()), 'Needs you', 'Suggestions', 'Went wrong', 'Today'],
    'Done since yesterday',
  ])
  expect(block.textContent).toContain('Have a look at the notes.')
  expect(block.textContent).toContain('and 3 more')
  expect(block.textContent).toContain('Your calendar couldn’t be read.')
  expect(
    within(block)
      .getByRole('link', { name: /^Open: builder asks/ })
      .getAttribute('href'),
  ).toBe('/b/tasks')
  // What waits no longer has nothing to open, and nobody claims that it was done: it may have expired.
  expect(within(block).getByText('Old ask').textContent).toBe('Old askNot waiting any more')
  expect(within(block).queryByRole('link', { name: /Old ask/ })).toBeNull()
  const call = within(block).getByRole('link', { name: 'Team call' })
  expect(call.getAttribute('rel')).toBe('noopener noreferrer')
  expect(call.getAttribute('target')).toBe('_blank')
  expect(block.textContent).toContain('All day')
})

afterEach(() => vi.useRealTimers())
test('S5-4: a brief of 08:00 greets by the time it is read, in the person’s zone, also in a window left open', async () => {
  // Only the date is set; the page's timers go on by themselves.
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime('2026-12-25T10:30:00.000Z')
  const timezone = 'Asia/Singapore'
  const at = '2026-12-25T00:00:00.000Z'
  lookServer.main = looking({ today: brief({ day: '2026-12-25', at, since: at, timezone }) })
  openApp('/b/home')
  const block = await screen.findByRole('region', { name: 'Good evening' })
  expect(block.textContent).toMatch(/Friday,? 25 December · from .+ at 08:00/)
  cleanup()
  vi.setSystemTime('2026-12-25T03:59:30.000Z')
  openApp('/b/home')
  await screen.findByRole('region', { name: 'Good morning' })
  act(() => void vi.advanceTimersByTime(61_000))
  expect(screen.getByRole('region', { name: 'Good afternoon' })).toBeTruthy()
})

test('U5-1ai: it folds to a line, and stays folded for this day', async () => {
  lookServer.main = looking({ today: full(), suggestions: [suggestion('s1')] })
  openApp('/b/home')
  fireEvent.click(await screen.findByRole('button', { name: /^Fold: Your brief/ }))
  const shut = screen.getByRole('region', { name: /^Your brief for/ })
  expect(shut.textContent).toContain('4 need you · 1 suggestion')
  expect(screen.queryByText('Release notes')).toBeNull()
  cleanup()
  openApp('/b/home')
  fireEvent.click(await screen.findByRole('button', { name: /^Open: Your brief/ }))
  expect(await screen.findByText('Release notes')).toBeTruthy()
})

test('U5-1ai: nothing to say is one line, without empty headings; yesterday’s is gone', async () => {
  lookServer.main = looking({ today: brief() })
  openApp('/b/home')
  const block = await screen.findByRole('region', { name: GREETING })
  expect(names(block)).toEqual([greeting(Date.now(), hereZone())])
  expect(block.textContent).toContain(
    'Nothing waits for you, nothing went wrong, nothing new is done, and nothing is due today.',
  )
  cleanup()
  lookServer.main = looking({ today: brief({ day: '2020-01-01' }) })
  openApp('/b/home')
  expect(await screen.findByText('I gave it to builder.')).toBeTruthy()
  expect(screen.queryByText(GREETING)).toBeNull()
})

test('U5-1ai: the head says when it looked around, and why it doesn’t in one line without a card', async () => {
  const at = new Date(Date.now() - 20 * 60_000).toISOString()
  lookServer.main = looking({ look: lookOn(), lookedAt: at, problem: 'The limit is reached.' })
  openApp('/b/home')
  expect(await screen.findByText(/looked around 20 min ago/)).toBeTruthy()
  expect(screen.getByText('The limit is reached.').getAttribute('role')).toBe('status')
  expect(document.querySelector('.bold-brief')).toBeNull()
})

test('U5-1ai: a new suggestion comes without opening the page again', async () => {
  openApp('/b/home')
  await screen.findByText('I gave it to builder.')
  expect(screen.queryByRole('region', { name: 'Suggestions' })).toBeNull()
  lookServer.main = looking({ suggestions: [suggestion('s1')] })
  emit('home.changed', { main: 'lead' })
  expect((await screen.findByRole('region', { name: 'Suggestions' })).textContent).toContain(
    'Suggestion s1',
  )
})

test('U5-1ah: a press does what the button says, and the keyboard goes on where it was', async () => {
  lookServer.main = looking({ suggestions: [suggestion('s1'), suggestion('s2')] })
  openApp('/b/home')
  const [first] = await screen.findAllByRole('button', { name: 'Give to builder' })
  first!.focus()
  fireEvent.click(first!)
  await waitFor(() => expect(lookServer.presses).toEqual([{ id: 's1', body: { do: 'go' } }]))
  const done = await screen.findByText('Given to builder.')
  expect(document.activeElement).toBe(done.closest('li'))
  expect(within(done.closest('li')!).getByRole('link').getAttribute('href')).toBe('/b/tasks')
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
  await waitFor(() => expect(lookServer.presses[1]).toEqual({ id: 's2', body: { do: 'not_now' } }))
  expect(await screen.findByText(/stays away until its source changes/)).toBeTruthy()
})

test('U5-1ah: one that is gone says so and leaves; a refused one stays with the reason', async () => {
  lookServer.main = looking({ suggestions: [suggestion('s1')] })
  lookServer.refuse = [
    { status: 403, code: 'rule_never', message: 'Your rules say never.' },
    { status: 409, code: 'gone', message: 'This suggestion is over.' },
  ]
  openApp('/b/home')
  const press = await screen.findByRole('button', { name: 'Give to builder' })
  fireEvent.click(press)
  expect((await screen.findByRole('alert')).textContent).toContain('Your rules say never.')
  fireEvent.click(press)
  expect(await screen.findByText('This suggestion is over.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Give to builder' })).toBeNull()
})
