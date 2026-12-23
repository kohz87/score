import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { job, mount, repeating as state, sent } from './repeating-helpers.tsx'

// The jobs that Score keeps (RT.R5-8): made for any agent whose engine has schedules, once or repeating, with a limit.

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
const own = (extra: Record<string, unknown> = {}) =>
  job('rj_1', 'builder', { by: 'score', title: 'Digest', timezone: zone, ...extra })
const at = (daysAgo: number) => {
  const date = new Date()
  date.setDate(date.getDate() - daysAgo)
  date.setHours(9, 0, 0, 0)
  return date.toISOString()
}
const fired = (outcome: string, reason: string | null = null) => ({
  lastFire: { at: at(1), outcome, reason, jobId: null },
})
const row = async () =>
  within(await screen.findByRole('list', { name: 'Schedules' })).getByRole('listitem')
const openNew = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'New schedule' }))
  const panel = within(await screen.findByRole('complementary', { name: 'New schedule' }))
  fireEvent.change(panel.getByLabelText('Title'), { target: { value: 'Digest' } })
  fireEvent.change(panel.getByLabelText('What it does'), { target: { value: 'Sum it up' } })
  return panel
}

test('a job for one time goes as a UTC time, without a chat: it works in the direct one', async () => {
  mount()
  const panel = await openNew()
  expect(panel.getByText('The agent remembers earlier runs in this chat.')).toBeTruthy()
  fireEvent.click(panel.getByRole('radio', { name: 'Once, on…' }))
  fireEvent.change(panel.getByLabelText('Date'), { target: { value: '2027-01-04' } })
  fireEvent.change(panel.getByLabelText('Time'), { target: { value: '09:30' } })
  fireEvent.click(panel.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(sent('POST')).toHaveLength(1))
  expect(sent('POST')[0]!.body).toEqual({
    title: 'Digest',
    prompt: 'Sum it up',
    schedule: `at ${new Date(2027, 0, 4, 9, 30).toISOString()}`,
    timezone: zone,
  })
})

test('a limit is only for a group chat, and must be an amount', async () => {
  mount()
  const panel = await openNew()
  expect(panel.queryByLabelText(/^Spend at most/)).toBeNull()
  fireEvent.click(panel.getByRole('radio', { name: 'A chat…' }))
  fireEvent.change(panel.getByLabelText('Chat for the results'), { target: { value: 'room-a' } })
  fireEvent.change(panel.getByLabelText(/^Spend at most/), { target: { value: 'two' } })
  fireEvent.click(panel.getByRole('button', { name: 'Save' }))
  expect((await panel.findByRole('alert')).textContent).toMatch(/limit in dollars/)
  fireEvent.change(panel.getByLabelText(/^Spend at most/), { target: { value: '1.5' } })
  fireEvent.click(panel.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(sent('POST')).toHaveLength(1))
  expect(sent('POST')[0]!.body).toMatchObject({ deliverTo: 'room-a', spendCapUsd: 1.5 })
})

test('a schedule only Hermes reads is refused before it is sent, with the forms Score reads', async () => {
  mount()
  const panel = await openNew()
  fireEvent.click(panel.getByRole('radio', { name: 'Custom' }))
  fireEvent.change(panel.getByLabelText('Schedule'), { target: { value: 'every monday 9am' } })
  fireEvent.click(panel.getByRole('button', { name: 'Save' }))
  expect((await panel.findByRole('alert')).textContent).toMatch(/^Write the schedule like/)
  expect(sent('POST')).toHaveLength(0)
})

test('an own job in the direct chat opens so, saves nothing when nothing changed, and moves as it is', async () => {
  state.jobs = [own({ deliverTo: { roomId: 'direct-builder', roomName: 'builder' } })]
  mount()
  expect((await row()).textContent).toContain('to builder (direct)')
  fireEvent.click(screen.getByRole('button', { name: 'Edit Digest' }))
  const panel = within(await screen.findByRole('complementary', { name: 'Edit Digest' }))
  const to = within(panel.getByRole('radiogroup', { name: 'Results go to' }))
  expect(to.getAllByRole('radio')).toHaveLength(2)
  expect(to.getByRole('radio', { checked: true }).textContent).toBe('builder (direct)')
  fireEvent.click(panel.getByRole('radio', { name: 'reviewer' }))
  expect(panel.getByText(/It goes on under reviewer on the same schedule/)).toBeTruthy()
  fireEvent.click(panel.getByRole('radio', { name: 'builder' }))
  fireEvent.click(panel.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
  expect(state.requests.filter((item) => item.method !== 'GET')).toHaveLength(0)
})

test.each([
  ['started', null, 'Ran yesterday 09:00', false],
  ['skipped', 'builder is paused.', 'Skipped yesterday 09:00: builder is paused.', false],
  ['failed', 'The key was refused.', 'Failed yesterday 09:00: The key was refused.', true],
  [
    'missed',
    'Score wasn’t running at that time.',
    'Missed yesterday 09:00: Score wasn’t running at that time. Run now starts it.',
    true,
  ],
])('the newest time, %s, is said with its reason', async (outcome, reason, words, wrong) => {
  state.jobs = [own(fired(outcome, reason))]
  mount()
  const said = within(await row()).getByText(words)
  expect(said.getAttribute('data-protected')).toBe(wrong ? 'block' : null)
})

test('a job Score turned off says why; only a job of Hermes’ is marked so; a far zone is named', async () => {
  const far = zone === 'Asia/Tokyo' ? 'Europe/Paris' : 'Asia/Tokyo'
  state.jobs = [
    own({ enabled: false, pausedReason: 'It failed three times.', timezone: far }),
    job('b2', 'builder', { title: 'Old one' }),
  ]
  mount()
  const [first, second] = within(
    await screen.findByRole('list', { name: 'Schedules' }),
  ).getAllByRole('listitem')
  expect(within(first!).getByText('Score turned this off: It failed three times.')).toBeTruthy()
  expect(within(first!).getByText(`Every day, 08:00 (${far})`)).toBeTruthy()
  expect(within(first!).queryByText('Hermes')).toBeNull()
  expect(within(second!).getByText('Hermes')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Edit Digest' }))
  const panel = within(await screen.findByRole('complementary', { name: 'Edit Digest' }))
  expect(panel.getByText(`${far} time, until you change it`)).toBeTruthy()
})

test('a refused Run now shows the server’s sentence; the unreadable line reads again', async () => {
  state.jobs = [own()]
  state.unreadable = ['reviewer']
  state.fail.add('POST /api/routines/rj_1/run')
  state.failStatus = 409
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'Run Digest now' }))
  expect(await screen.findByText('Hermes said no.')).toBeTruthy()
  const before = sent('GET', '/api/routines').length
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(sent('GET', '/api/routines').length).toBeGreaterThan(before))
})
