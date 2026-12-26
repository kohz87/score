import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import type { TaskStart } from '@score/contract'
import { boldTasksState as state, card, column, detailOf, json, mount, task } from '../BoldTasks-helpers.tsx' // prettier-ignore
import { carriedForm, repeatLink } from './repeat-link.ts'
import {
  codingAgent,
  newTask,
  put,
  radio,
  sent,
  start,
  TOMORROW,
  waiting,
  world,
} from './start-helpers.tsx'

// Decision 229 on the Tasks page: one choice of when a task starts, said and changed everywhere it stands.

test('New task: a time by a short cut and a task found by its words, said in one sentence', async () => {
  put(waiting('t12', {}, { title: 'Write the plan' }), waiting('t13', {}, { title: 'Paint it' }))
  const dialog = await newTask()
  fireEvent.click(radio('At a time'))
  fireEvent.click(dialog.getByRole('button', { name: 'Create task' }))
  expect(dialog.getByRole('alert').textContent).toBe('Choose a day and a time.')
  fireEvent.click(dialog.getByRole('button', { name: 'Monday 9:00' }))
  expect(dialog.getByRole('status').textContent).toContain('Monday 9:00. You don’t have to be here')
  fireEvent.click(dialog.getByRole('button', { name: '+ Also wait for other tasks' }))
  fireEvent.change(dialog.getByLabelText('Find a task'), { target: { value: 'PLAN' } })
  const list = within(dialog.getByRole('list', { name: 'Tasks to wait for' }))
  expect(list.getAllByRole('checkbox')).toHaveLength(1)
  fireEvent.click(list.getByRole('checkbox'))
  expect(dialog.getByRole('status').textContent).toContain('After T12, not before Monday 9:00')
  fireEvent.click(dialog.getByRole('button', { name: 'Create task' }))
  await waitFor(() => expect(sent()).toHaveLength(1))
  expect(sent()[0]!['when']).toEqual({
    ...{ kind: 'wait', at: '2026-12-28T09:00:00.000Z', timezone: 'UTC' },
    ...{ after: ['t12'], rule: 'done' },
  })
})

test('an agent that may not work unwatched is said to be before anything is saved, with the way to allow it', async () => {
  put()
  world.coding = [codingAgent(false)]
  const dialog = await newTask()
  fireEvent.click(radio('At a time'))
  const told = await dialog.findByRole('alert')
  expect(told.textContent).toContain('builder works only while you ask it to')
  expect(within(told).getByRole('link').getAttribute('href')).toBe('/b/agents/builder#agent-safety')
  const create = dialog.getByRole<HTMLButtonElement>('button', { name: 'Create task' })
  expect(create.disabled).toBe(true)
  // Whoever starts it is there: nothing is in the way.
  for (const name of ['Now', 'After other tasks', 'I start it myself']) {
    fireEvent.click(radio(name))
    expect(create.disabled, name).toBe(false)
  }
  fireEvent.change(dialog.getByLabelText('Who does it'), { target: { value: 'lead' } })
  fireEvent.click(radio('At a time'))
  expect(create.disabled).toBe(false)
})

test('the card says when, the next one due stands first, and its menu starts, changes and takes off', async () => {
  put(
    waiting('t1', { wanted: false }),
    waiting('t2', { at: '2026-12-28T09:00:00.000Z' }),
    waiting('t3', { at: TOMORROW, after: [{ id: 't1', key: 'T-1', state: 'idle' }] }),
  )
  state.onAction = () => json({ hermesStatus: 'ready' })
  mount()
  await screen.findByRole('button', { name: 'T3 Task t3' })
  const names = within(column('To do')).getAllByRole('article').map((one) => one.getAttribute('aria-label')) // prettier-ignore
  expect(names).toEqual(['Task t3', 'Task t2', 'Task t1'])
  expect(card('t3').textContent).toContain('After T-1, not before tomorrow 9:00')
  expect(card('t3').textContent).toContain('Nobody has started T-1 yet.')
  expect(card('t2').textContent).toContain('Monday 9:00')
  expect(card('t1').textContent).toMatch(/ · You start it/)
  // The clock stands only where something is waited for.
  expect(['t1', 't2', 't3'].map((id) => card(id).querySelectorAll('.bold-ts-clock').length)).toEqual([0, 1, 1]) // prettier-ignore
  const menu = (id: string) => within(card(id)).getByRole<HTMLSelectElement>('combobox')
  const words = [...menu('t2').options].map((one) => one.text)
  expect(words).toEqual(['To do', 'Start now', 'Needs you', 'Done', 'Change time…', 'Take the time off']) // prettier-ignore
  fireEvent.change(menu('t2'), { target: { value: 'off' } })
  await waitFor(() => expect(world.patched).toHaveLength(1))
  expect(world.patched[0]!.body).toEqual({
    when: { kind: 'myself' },
    seen: state.tasks[1]!.updatedAt,
  })
  fireEvent.change(menu('t3'), { target: { value: 'doing' } })
  await waitFor(() => expect(sent()).toEqual([{ action: 'start_now', from: 'planned' }]))
  fireEvent.change(menu('t2'), { target: { value: 'when' } })
  const details = within(await screen.findByRole('dialog', { name: 'Task details' }))
  expect(details.getByRole<HTMLInputElement>('radio', { name: 'At a time' }).checked).toBe(true)
  expect(details.getByLabelText<HTMLInputElement>('Day').value).toBe('2026-12-28')
})

test('the details say who set it and what holds it up; Start now, and another time', async () => {
  put(
    waiting('t1', {}),
    waiting('t2', { at: TOMORROW, by: 'lead', rule: 'ended', after: [{ id: 't1', key: 'T-1', state: 'stuck' }] }), // prettier-ignore
  )
  mount('/b/tasks/t2')
  const part = within(await screen.findByRole('region', { name: 'When it starts' }))
  expect(part.getByText(/After T-1 ends, not before tomorrow 9:00/).textContent).toContain('whatever comes out') // prettier-ignore
  expect(part.getByText('Set by lead')).toBeTruthy()
  expect(part.getByText(/T-1 needs you before this can start/)).toBeTruthy()
  expect(part.getByRole('link', { name: 'Open it' }).getAttribute('href')).toBe('/b/tasks/t1')
  // One place for it: not a second time under "Move it".
  expect(screen.getAllByRole('button', { name: 'Start now' })).toHaveLength(1)
  fireEvent.click(part.getByRole('button', { name: 'Start now' }))
  await waitFor(() => expect(world.patched[0]?.body['when']).toEqual({ kind: 'now' }))
  await waitFor(() =>
    expect(part.getByRole<HTMLButtonElement>('button', { name: 'Change time…' }).disabled).toBe(
      false,
    ),
  )
  fireEvent.click(part.getByRole('button', { name: 'Change time…' }))
  const form = within(screen.getByRole('form', { name: 'When it starts' }))
  fireEvent.click(form.getByRole('button', { name: 'Don’t wait for other tasks' }))
  fireEvent.click(form.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(world.patched).toHaveLength(2))
  expect(world.patched[1]!.body['when']).toEqual({ kind: 'wait', at: TOMORROW, timezone: 'UTC' })
})

test('one that was due while Score was off asks in Needs you: start now, or choose when', async () => {
  put(
    task('t1', {
      ...{ by: 'score', column: 'needs_you', hermesStatus: 'blocked', note: 'It was due.' },
      ...{ badge: { kind: 'blocked', label: 'Blocked' } },
      start: start({ late: '2026-12-24T09:00:00.000Z' }),
      need: { kind: 'late', why: 'Its time passed, and Score couldn’t start it then.', choices: [] }, // prettier-ignore
    }),
  )
  mount('/b/tasks/t1')
  const block = within(await screen.findByLabelText('Needs you', { selector: 'div' }))
  expect(block.getByText('It was due yesterday 9:00. Score couldn’t start it then. Start now?')).toBeTruthy() // prettier-ignore
  fireEvent.click(block.getByRole('button', { name: 'Choose when…' }))
  expect(screen.getByRole('form', { name: 'When it starts' })).toBeTruthy()
  // The whole text stands there before the press, and only that text is started.
  expect(block.getByRole('region', { name: /^All that .+ gets$/ })).toBeTruthy()
  const now = () => block.getByRole<HTMLButtonElement>('button', { name: 'Start now' })
  await waitFor(() => expect(now().disabled).toBe(false))
  fireEvent.click(now())
  const seen = (state.details['t1'] as { updatedAt: string }).updatedAt
  await waitFor(() => expect(sent()).toEqual([{ action: 'unblock', from: 'needs_you', seen }]))
})

test('a card of a late task says so in the person’s own time, and what Score wrote is not theirs', async () => {
  const said = 'It was due Thu 24 Dec, 10:00 (Europe/Berlin).'
  put(
    task('t1', {
      ...{ by: 'score', column: 'needs_you', hermesStatus: 'blocked', note: said },
      start: start({ late: '2026-12-24T09:00:00.000Z' }),
      need: { kind: 'late', why: 'Its time passed, and Score couldn’t start it then.', choices: [] }, // prettier-ignore
    }),
  )
  const line = { at: '2026-12-25T09:00:00.000Z', text: said }
  state.details['t1'] = {
    ...state.details['t1']!,
    activity: [
      { ...line, agentId: null },
      { ...line, agentId: 'you' },
    ],
  }
  mount()
  const late = within(await screen.findByRole('article', { name: /.+/ }))
  expect(late.getByText(/^It was due yesterday 9:00\./)).toBeTruthy()
  fireEvent.click(late.getByRole('button', { name: 'T1 Task t1' }))
  const comments = within(await screen.findByRole('region', { name: 'Comments' }))
  await waitFor(() => expect(comments.getAllByText(said)).toHaveLength(2))
  expect([...document.querySelectorAll('.bold-tb-comment strong')].map((one) => one.textContent)).toEqual(['Score', 'You']) // prettier-ignore
})

const changed = () =>
  json(
    { error: { code: 'task_changed', message: 'This task was changed since you read it.' } },
    409,
  )

test('two windows: another time is not saved over what somebody changed, and the choice stays', async () => {
  put(waiting('t1', { at: TOMORROW }))
  mount('/b/tasks/t1')
  fireEvent.click(await screen.findByRole('button', { name: 'Change time…' }))
  const form = within(screen.getByRole('form', { name: 'When it starts' }))
  fireEvent.click(form.getByRole('button', { name: 'Monday 9:00' }))
  const theirs = (change: Partial<TaskStart>, updatedAt: string) => () => {
    put(waiting('t1', change, { updatedAt }))
    return changed()
  }
  const read = state.tasks[0]!.updatedAt
  const other = '2026-12-27T17:00:00.000Z'
  world.refuse = [theirs({ at: other }, '2026-12-25T09:00:00.000Z')]
  fireEvent.click(form.getByRole('button', { name: 'Save' }))
  expect((await form.findByRole('alert')).textContent).toContain('meanwhile: Sunday 17:00.')
  expect(form.getByLabelText<HTMLInputElement>('Day').value).toBe('2026-12-28')
  // Changed once more, but not when it starts: that needs no question.
  world.refuse = [theirs({ at: other }, '2026-12-25T09:30:00.000Z')]
  fireEvent.click(form.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(world.patched).toHaveLength(3))
  expect(world.patched.map(({ body }) => body['seen'])).toEqual([
    ...[read, '2026-12-25T09:00:00.000Z', '2026-12-25T09:30:00.000Z'],
  ])
  await waitFor(() => expect(screen.queryByRole('form', { name: 'When it starts' })).toBeNull())
})

test('two windows: an edit keeps what the other one wrote, and names what both changed', async () => {
  put(waiting('t1', {}, { title: 'Old' }))
  mount('/b/tasks/t1')
  const details = within(await screen.findByRole('dialog', { name: 'Task details' }))
  await waitFor(() => expect(details.getByRole<HTMLButtonElement>('button', { name: 'Edit' }).disabled).toBe(false)) // prettier-ignore
  fireEvent.click(details.getByRole('button', { name: 'Edit' }))
  fireEvent.change(details.getByLabelText('Title'), { target: { value: 'Mine' } })
  const theirs = (title: string, updatedAt: string) => {
    state.details['t1'] = detailOf(waiting('t1', {}, { title, updatedAt }), { body: 'Theirs' })
    return changed()
  }
  world.refuse = [() => theirs('Other', '2026-12-25T09:00:00.000Z')]
  fireEvent.click(details.getByRole('button', { name: 'Save changes' }))
  expect((await details.findByRole('alert')).textContent).toMatch(/^Somebody changed its title meanwhile/) // prettier-ignore
  expect(details.getByLabelText<HTMLInputElement>('Title').value).toBe('Mine')
  expect(details.getByLabelText<HTMLTextAreaElement>('Description').value).toBe('Theirs')
  // Changed once more, but not what the person wrote: that needs no question.
  world.refuse = [() => theirs('Other', '2026-12-25T09:30:00.000Z')]
  fireEvent.click(details.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(details.queryByRole('button', { name: 'Save changes' })).toBeNull())
  expect(world.patched.map(({ body }) => body)).toEqual([
    { title: 'Mine', seen: expect.any(String) },
    { title: 'Mine', seen: '2026-12-25T09:00:00.000Z' },
    { title: 'Mine', seen: '2026-12-25T09:30:00.000Z' },
  ])
})

test('“Repeat it…” takes the words, the agent, the chat and the hour along', () => {
  const link = repeatLink({
    ...{ title: ' Tidy up ', body: '', agentId: 'builder', roomId: 'room-a' },
    at: { date: '2026-12-28', time: '09:00' },
  })
  expect(link.to).toBe('/b/workflows/scheduled?new=1&agent=builder')
  expect(carriedForm(link.state)).toEqual({
    ...{ title: 'Tidy up', prompt: 'Tidy up', time: '09:00', deliver: 'chat', roomId: 'room-a' },
  })
  for (const other of [null, undefined, 'x', {}, { repeat: 1 }, { repeat: { title: 3 } }])
    expect(carriedForm(other)).toEqual({})
})
