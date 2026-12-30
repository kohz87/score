import type { BotScreenStatus } from '@score/contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { BoldScreenView } from '../BoldScreen.tsx'
import { builder, frames, markers, ScreenRoot } from '../BoldScreen-helpers.tsx'
import type { LiveScreen } from './use-live-screen.ts'

// Invariant U1-16a, every case: the page says "You have control" exactly while keys and pointer reach the desktop, and
// "Watching · read-only" otherwise, but not beside a screen that is off or can't be shown (DT-28); and there is one desktop, never a live picture beside a recorded one.

afterEach(cleanup)

const control = {
  takeoverId: 'to1',
  since: '2026-10-24T09:08:00.000Z',
  idleExpiresAt: '2026-10-24T09:13:00.000Z',
  expiresAt: '2026-10-24T09:38:00.000Z',
}
const size = { width: 960, height: 600, frameSeq: 1 }
const statuses: (BotScreenStatus | undefined)[] = [
  undefined,
  { state: 'off' },
  { state: 'human' },
  { state: 'sandboxed' },
  { state: 'unavailable', reason: 'No bridge.' },
  { state: 'running', ...size },
  { state: 'running', ...size, control },
]
const cases = statuses.flatMap((status) =>
  [false, true].flatMap((hidden) =>
    [false, true].flatMap((failed) =>
      [false, true].map((replay) => ({ status, hidden, failed, replay })),
    ),
  ),
)

const desktop = (over: Partial<LiveScreen>): LiveScreen => ({
  status: undefined,
  failed: false,
  hidden: false,
  toggleHidden: vi.fn(),
  confirming: false,
  ask: vi.fn(),
  taken: vi.fn(),
  ended: null,
  session: {
    push: vi.fn(),
    lastInputAt: { current: 0 },
    handBack: vi.fn(),
  } as unknown as LiveScreen['session'],
  handBack: vi.fn(),
  ...over,
})

test.each(cases)('$status hidden=$hidden failed=$failed replay=$replay', (at) => {
  render(
    <ScreenRoot>
      <BoldScreenView
        agent={builder}
        frames={frames}
        markers={markers}
        approvals={[]}
        from={at.replay ? 1 : null}
        desktop={desktop(at)}
      />
    </ScreenRoot>,
  )
  const input = screen.queryByRole('application') !== null
  const inControl = Boolean(at.status?.control) && !at.hidden
  expect(input).toBe(inControl)
  const state = at.status?.state ?? (at.failed ? 'unknown' : 'running')
  const nothing = !at.replay && !at.hidden && !['running', 'human'].includes(state)
  expect(screen.queryByText('Watching · read-only') === null).toBe(input || nothing)
  expect(screen.queryByText(/^(off|not shown)$/) !== null).toBe(nothing)
  expect(screen.queryAllByText('You have control').length > 0).toBe(input)
  expect(screen.queryByRole('button', { name: 'Give back control' }) !== null).toBe(input)
  // Typed text has a field only then, and the past can't be opened over the person's keys.
  expect(screen.queryByRole('textbox', { name: /Text to type/ }) !== null).toBe(input)
  expect(screen.getByRole<HTMLInputElement>('slider').disabled).toBe(input)

  const picture = screen.queryByAltText('builder’s screen, live') !== null
  const recorded = screen.queryByRole('group', { name: /^(Terminal|Editor|Browser)$/ }) !== null
  expect(picture && recorded).toBe(false)
  if (picture) expect(at.status?.state).toBe('running')
  // While a person is at the desktop nothing live is shown, and the page says so.
  if (at.status?.state === 'human' && !at.hidden && !at.replay) {
    expect(picture || recorded).toBe(false)
    expect(screen.getByText('Someone else took over in the Hermes app')).toBeDefined()
  }
})

test('taking over from the past goes live first', () => {
  const live = desktop({ status: { state: 'running', ...size } })
  render(
    <ScreenRoot>
      <BoldScreenView
        agent={builder}
        frames={frames}
        markers={markers}
        approvals={[]}
        from={1}
        desktop={live}
      />
    </ScreenRoot>,
  )
  expect(screen.queryByAltText('builder’s screen, live')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Take over' }))
  expect(live.ask).toHaveBeenCalledWith(true)
  expect(screen.getByAltText('builder’s screen, live')).toBeDefined()
})
