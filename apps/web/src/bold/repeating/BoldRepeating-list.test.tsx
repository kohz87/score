import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { job, mount, repeating as state, sent } from './repeating-helpers.tsx'

const recipe = (extra: Record<string, unknown> = {}) => ({
  workflowId: 'wf1',
  recipeName: 'Release notes',
  schedule: '0 16 * * 5',
  timezone: 'UTC',
  roomId: 'room-a',
  roomName: '#release',
  enabled: true,
  nextRunAt: null,
  lastRun: null,
  ...extra,
})

const listed = async () =>
  within(await screen.findByRole('list', { name: 'Schedules' })).findAllByRole('listitem')

function seed() {
  state.jobs = [
    job('b1', 'builder', {
      title: 'Morning summary',
      description: 'Summarise yesterday',
      deliverTo: { roomId: 'room-a', roomName: 'Team room' },
    }),
    job('b2', 'builder', { title: 'Dependency check', schedule: '0 9 * * 1', enabled: false }),
    job('l1', 'lead', { title: 'Weekly report', model: 'deep', schedule: 'every 2h' }),
  ]
  state.schedules = [recipe()]
}

test('the list shows jobs and recipes with schedule words, model, results and state', async () => {
  seed()
  mount()
  const rows = await listed()
  expect(rows).toHaveLength(4)
  const morning = within(rows[0]!)
  expect(morning.getByText('Morning summary')).toBeTruthy()
  expect(morning.getByText('Summarise yesterday')).toBeTruthy()
  expect(morning.getByText('Every day, 08:00')).toBeTruthy()
  expect(await morning.findByText('its own · demo-model')).toBeTruthy()
  expect(morning.getByText(/to Team room$/)).toBeTruthy()
  expect(morning.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  expect(within(rows[1]!).getByText('Mondays, 09:00')).toBeTruthy()
  expect(within(rows[1]!).getByText('Paused · Just the run')).toBeTruthy()
  expect(within(rows[1]!).getByRole('switch').getAttribute('aria-checked')).toBe('false')
  expect(within(rows[2]!).getByText('Every 2 hours')).toBeTruthy()
  const pinned = within(rows[2]!).getByText('deep · pinned')
  expect(pinned.className).toContain('is-pinned')
  const release = within(rows[3]!)
  expect(release.getByText('a model per step')).toBeTruthy()
  expect(release.getByText('Workflow')).toBeTruthy()
  expect(release.getByText('On')).toBeTruthy()
  expect(release.getByRole('link', { name: 'Release notes' }).getAttribute('href')).toBe(
    '/b/workflows/wf1',
  )
  // Edit opens the form that holds the schedule.
  expect(release.getByRole('link', { name: 'Edit Release notes' }).getAttribute('href')).toBe(
    '/b/workflows/wf1#start',
  )
})

test('the list filters by agent and by workflows, with counts', async () => {
  seed()
  mount()
  await listed()
  const filter = screen.getByRole('combobox', { name: 'Assigned to' }) as HTMLSelectElement
  await waitFor(() =>
    expect([...filter.options].map((option) => option.textContent)).toEqual([
      'Everyone · 4',
      'builder · 2',
      'lead · 1',
      'Workflows · 1',
    ]),
  )
  const pick = (label: string) =>
    fireEvent.change(filter, {
      target: { value: [...filter.options].find((option) => option.textContent === label)!.value },
    })
  pick('builder · 2')
  expect(await listed()).toHaveLength(2)
  pick('Workflows · 1')
  expect(screen.queryByText('Morning summary')).toBeNull()
  expect(screen.getByText('Release notes')).toBeTruthy()
  pick('Everyone · 4')
  expect(await listed()).toHaveLength(4)
})

test('a missed or failed recipe run says so in words, as a protected note', async () => {
  state.schedules = [
    recipe({
      lastRun: { at: new Date().toISOString(), outcome: 'missed', briefId: null, reason: null },
    }),
    recipe({
      workflowId: 'wf2',
      recipeName: 'Other',
      lastRun: {
        at: new Date().toISOString(),
        outcome: 'failed',
        briefId: null,
        reason: 'The chat is gone.',
      },
    }),
  ]
  mount()
  const missed = await screen.findByText(/Missed .*Score wasn’t running/)
  expect(missed.getAttribute('data-protected')).toBe('block')
  expect(screen.getByText(/Failed .*The chat is gone\./)).toBeTruthy()
})

test('agents whose jobs could not be read are named', async () => {
  seed()
  state.unreadable = ['reviewer']
  mount()
  const alert = await screen.findByText(/Couldn’t read the jobs of reviewer/)
  expect(alert.getAttribute('role')).toBe('alert')
})

test('Run now posts once with a key; a recipe runs through its schedule', async () => {
  seed()
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'Run Morning summary now' }))
  await waitFor(() => expect(sent('POST', '/api/routines/')).toHaveLength(1))
  const run = sent('POST', '/api/routines/')[0]!
  expect(run.path).toBe('/api/routines/b1/run')
  expect(run.key).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Run Release notes now' }))
  await waitFor(() => expect(sent('POST', '/api/workflows/')).toHaveLength(1))
  expect(sent('POST', '/api/workflows/')[0]).toMatchObject({
    path: '/api/workflows/wf1/schedule/run',
    body: {},
  })
  expect(await screen.findByText('Started Release notes.')).toBeTruthy()
})

test('an empty list says so and still offers the new job', async () => {
  mount()
  const said = await screen.findByText(/No schedules yet/)
  // U1-33: the one button stands in the middle, under the sentence.
  const button = screen.getByRole('button', { name: 'New schedule' })
  expect(button.parentElement).toBe(said.parentElement)
  expect(button.parentElement!.className).toBe('page-empty')
})

test('U1-33: with a schedule the button stands at the head of the list', async () => {
  seed()
  mount()
  await listed()
  const button = screen.getByRole('button', { name: 'New schedule' })
  expect(button.closest('.bold-wfp-lede-row')).toBeTruthy()
  expect(document.querySelector('.page-empty')).toBeNull()
})

test('on a phone the list is the same cards', async () => {
  seed()
  state.phone = true
  mount()
  const cards = await listed()
  expect(cards).toHaveLength(4)
  expect(within(cards[0]!).getByText('Every day, 08:00')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'New schedule' })).toBeTruthy()
})

test('the phone styles make every control 44px', () => {
  const list = readFileSync(join(__dirname, './bold-repeating-list.css'), 'utf8')
  const tabs = readFileSync(join(__dirname, '../workflows/workflows-page.css'), 'utf8')
  const panel = readFileSync(join(__dirname, './bold-repeating-panel.css'), 'utf8')
  const space = readFileSync(join(__dirname, '../space.css'), 'utf8')
  const phone = (css: string) => css.slice(css.lastIndexOf('@media (max-width: 600px)'))
  // New schedule, Run now, Edit, the filter and the title are as high as the shell's button, 44px for a finger.
  expect(phone(space)).toMatch(/--btn-h: 44px/)
  expect(list).toMatch(/\.bold-rj-filter select \{[^}]*height: var\(--btn-h\)/)
  expect(phone(list)).toMatch(/\.bold-rj-title \{[^}]*min-height: var\(--btn-h\)/)
  // The switch is 26px with 10px of its own above and below: 46px.
  expect(list).toMatch(/\.bold-rj-switch \{[^}]*height: 26px/)
  expect(list).toMatch(/\.bold-rj-switch::before \{[^}]*inset: -10px 0/)
  expect(tabs.slice(tabs.indexOf('@media (max-width: 600px)'))).toMatch(/min-height: 44px/)
  expect(phone(panel)).toMatch(/height: 100dvh/)
  expect(phone(panel)).toMatch(/min-height: 44px/)
})

test('results into an agent’s direct chat read "{agent} (direct)"', async () => {
  state.jobs = [
    job('d1', 'builder', { deliverTo: { roomId: 'direct-builder', roomName: 'builder' } }),
  ]
  mount()
  expect(await screen.findByText(/to builder \(direct\)$/)).toBeTruthy()
})

test('the first job on an empty list opens its panel on a wide page', async () => {
  state.wide = true
  mount()
  await screen.findByText(/No schedules yet/)
  fireEvent.click(screen.getByRole('button', { name: 'New schedule' }))
  const panel = await screen.findByRole('complementary', { name: 'New schedule' })
  expect(within(panel).getByRole('button', { name: 'Save' })).toBeTruthy()
  expect(screen.queryByText(/No schedules yet/)).toBeNull()
  expect(screen.getByRole('button', { name: 'New schedule' })).toBeTruthy()
  fireEvent.click(within(panel).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(screen.getByRole('button', { name: 'New schedule' })).toBeTruthy()
})

test('rows say whether the model follows the agent or is pinned', async () => {
  state.jobs = [
    job('f1', 'builder', { title: 'First follower' }),
    job('f2', 'builder', { title: 'Second follower' }),
    job('p1', 'builder', { title: 'Pinned one', model: 'deep' }),
  ]
  mount()
  const rows = await listed()
  expect(await screen.findAllByText('its own · demo-model')).toHaveLength(2)
  expect(within(rows[0]!).getByText('its own · demo-model')).toBeTruthy()
  expect(within(rows[1]!).getByText('its own · demo-model')).toBeTruthy()
  expect(within(rows[2]!).getByText('deep · pinned')).toBeTruthy()
})

test('an agent’s job turns on and off from its row; a workflow’s row keeps its state as words', async () => {
  seed()
  mount()
  await listed()
  const on = screen.getByRole('switch', { name: 'Turn Morning summary on or off' })
  expect(on.getAttribute('aria-checked')).toBe('true')
  expect(screen.queryByRole('switch', { name: 'Turn Release notes on or off' })).toBeNull()
  fireEvent.click(on)
  await waitFor(() => expect(sent('PATCH', '/api/routines/')).toHaveLength(1))
  expect(sent('PATCH', '/api/routines/')[0]).toMatchObject({
    path: '/api/routines/b1',
    body: { enabled: false },
  })
  expect(await screen.findByText('Morning summary is paused.')).toBeTruthy()
})

test('the page says which schedules need Score running: not only workflows, also the jobs of agents Hermes doesn’t run', async () => {
  seed()
  mount()
  await listed()
  const note = screen.getByText(/even when Score is closed/).textContent
  expect(note).toMatch(/^A Hermes agent’s job runs even when Score is closed/)
  expect(note).toMatch(/Score starts the other agents’ jobs and the workflows/)
})

// U1-14e: the server leaves the jobs' texts out for a browser that isn't paired; the page says so and offers nothing it refuses.
test('without pairing the list has name, agent, time and state, and the way to pair', async () => {
  state.needsPairing = true
  state.jobs = [job('b1', 'builder', { title: 'Morning summary', description: '', enabled: false })]
  mount()
  const [row] = await listed()
  expect(within(row!).getByText('Morning summary')).toBeTruthy()
  expect(within(row!).getByText('Every day, 08:00')).toBeTruthy()
  expect(row!.textContent).toContain('Paused')
  // Neither a model nor a chat is made up for what was left out.
  expect(row!.textContent).not.toMatch(/its own|Just the run|direct/)
  expect(within(row!).queryAllByRole('button')).toHaveLength(0)
  expect(within(row!).queryByRole('switch')).toBeNull()
  expect(screen.getByRole('link', { name: 'Open the pairing page' }).getAttribute('href')).toBe(
    '/pair',
  )
  expect(screen.getByRole('button', { name: 'New schedule' })).toHaveProperty('disabled', true)
})
