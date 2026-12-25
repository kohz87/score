import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import type { TaskSummary } from '@score/contract'
import { boldTasksState as state, card, detailOf, mount } from '../BoldTasks-helpers.tsx'
import {
  codingAgent,
  newTask,
  put,
  radio,
  start,
  TOMORROW,
  waiting,
  world,
} from './start-helpers.tsx'
import { allTasksQuery } from '../room/task-queries.ts'
import { blankStart } from './start-form.ts'
import { startsAlone } from './starts-alone.ts'

// Decision 229: each small rule of the choice, by itself. Every one was seen failing with its guard taken out.

const behind = (key: string, state = 'idle') => ({ after: [{ id: key.toLowerCase(), key, state }] }) as never // prettier-ignore

test('the list of tasks to wait for is full at 20, and Enter in its search sends nothing', async () => {
  put(...Array.from({ length: 21 }, (_, n) => waiting(`t${n + 1}`, {})))
  const dialog = await newTask()
  fireEvent.click(radio('After other tasks'))
  const boxes = () =>
    within(dialog.getByRole('list', { name: 'Tasks to wait for' })).getAllByRole<HTMLInputElement>('checkbox') // prettier-ignore
  for (let n = 0; n < 19; n += 1) fireEvent.click(boxes()[n]!)
  expect(boxes().every((box) => !box.disabled)).toBe(true)
  fireEvent.click(boxes()[19]!)
  expect(boxes().map((box) => box.disabled)).toEqual([...Array<boolean>(20).fill(false), true])
  expect(dialog.getByText('That is the most: 20 tasks.')).toBeTruthy()
  // One less, and there is a place again.
  fireEvent.click(boxes()[0]!)
  expect(boxes()[20]!.disabled).toBe(false)
  const search = dialog.getByLabelText('Find a task')
  const enter = createEvent.keyDown(search, { key: 'Enter' })
  fireEvent(search, enter)
  expect(enter.defaultPrevented).toBe(true)
  const letter = createEvent.keyDown(search, { key: 'e' })
  fireEvent(search, letter)
  expect(letter.defaultPrevented).toBe(false)
})

test('the details offer every other open task to wait for, and not the task itself', async () => {
  put(waiting('t1', {}), waiting('t2', {}), waiting('t3', {}, { column: 'done' }))
  mount('/b/tasks/t1')
  fireEvent.click(await screen.findByRole('button', { name: 'Choose when…' }))
  fireEvent.click(radio('After other tasks'))
  const list = within(screen.getByRole('list', { name: 'Tasks to wait for' }))
  expect(list.getAllByRole('checkbox').map((box) => box.closest('label')!.textContent)).toEqual(['T2Task t2']) // prettier-ignore
  expect(
    screen.getByLabelText('Also when one went wrong or still waits for your look'),
  ).toBeTruthy()
})

test('in the details, too, nothing is saved that its agent may not start', async () => {
  put(waiting('t1', {}))
  world.coding = [codingAgent(false)]
  mount('/b/tasks/t1')
  fireEvent.click(await screen.findByRole('button', { name: 'Choose when…' }))
  fireEvent.click(radio('At a time'))
  const form = within(screen.getByRole('form', { name: 'When it starts' }))
  expect((await form.findByRole('alert')).textContent).toContain('can’t start at a set time.')
  const save = form.getByRole<HTMLButtonElement>('button', { name: 'Save' })
  expect(save.disabled).toBe(true)
  fireEvent.click(radio('I start it myself'))
  expect(save.disabled).toBe(false)
})

test('a task behind one that starts without the person is stopped before it is saved, and says which one', async () => {
  put(
    waiting('t1', { at: TOMORROW }),
    waiting('t2', behind('T1')),
    waiting('t3', {}),
    waiting('t4', {}, { began: 'outside', hermesStatus: 'running', column: 'working' }),
  )
  world.coding = [codingAgent(false)]
  const dialog = await newTask()
  fireEvent.click(radio('After other tasks'))
  const create = dialog.getByRole<HTMLButtonElement>('button', { name: 'Create task' })
  const box = (name: string) => dialog.getByRole('checkbox', { name })
  fireEvent.click(box('T3Task t3'))
  await waitFor(() => expect(create.disabled).toBe(false))
  fireEvent.click(box('T2Task t2'))
  const told = await dialog.findByRole('alert')
  expect(told.textContent).toContain('can’t go on after T1, which starts by itself. To allow it')
  expect(create.disabled).toBe(true)
  // From outside weighs more, and no switch allows it.
  fireEvent.click(box('T4Task t4'))
  expect(dialog.getByRole('alert').textContent).toMatch(/can’t go on after T4, which was started from outside Score\. Choose another agent, or start this yourself\.$/) // prettier-ignore
  expect(within(dialog.getByRole('alert')).queryByRole('link')).toBeNull()
  fireEvent.change(dialog.getByLabelText('Who does it'), { target: { value: 'lead' } })
  expect(create.disabled).toBe(false)
})

test('who begins a chain, over any tasks and also round in a circle', () => {
  const board = [
    waiting('t1', { at: TOMORROW }),
    waiting('t2', behind('T1')),
    waiting('t3', behind('T2')),
    waiting('t4', behind('T5')),
    waiting('t5', behind('T4')),
    waiting('t6', {}, { began: 'outside', hermesStatus: 'blocked' }),
    waiting('t7', { wanted: false }, { began: 'outside' }),
    waiting('t8', {}, { began: 'schedule', hermesStatus: 'running' }),
    waiting('t9', {}, { began: 'outside', hermesStatus: 'running' }),
  ] as unknown as TaskSummary[]
  const of = (...after: string[]) => startsAlone({ ...blankStart(), kind: 'after', after }, board)
  expect(of('t3')).toEqual({ key: 'T1', how: 'schedule' })
  expect(of('t8')).toEqual({ key: 'T8', how: 'schedule' })
  // The most careful one counts, wherever it stands.
  expect(of('t8', 't3', 't9')).toEqual({ key: 'T9', how: 'outside' })
  for (const mine of [of(), of('t4'), of('t6'), of('t7'), of('gone')]) expect(mine).toBeNull()
  expect(startsAlone({ ...blankStart(), kind: 'time' }, board)).toEqual({ key: null, how: 'schedule' }) // prettier-ignore
  // What stands in the part that isn't chosen counts for nothing.
  expect(startsAlone({ ...blankStart(), kind: 'now', after: ['t3'] }, board)).toBeNull()
})

test('open details are read again when the list knows a later state of the task', async () => {
  put(waiting('t1', {}))
  state.details['t1'] = detailOf(waiting('t1', {}), {
    steps: [{ id: 's1', text: 'The first words', done: false }],
  })
  const { queries } = mount('/b/tasks/t1')
  expect(await screen.findByText('The first words')).toBeTruthy()
  const reads = () => state.requests.filter(({ url }) => url === '/api/tasks/t1').length
  const before = reads()
  const updatedAt = '2026-12-25T09:59:00.000Z'
  state.tasks = [waiting('t1', {}, { updatedAt })]
  state.details['t1'] = detailOf(state.tasks[0]!, {
    steps: [{ id: 's1', text: 'The second words', done: false }],
  })
  await act(() => queries.register(allTasksQuery).refetch())
  expect(await screen.findByText('The second words')).toBeTruthy()
  expect(reads()).toBe(before + 1)
})

test('“You start it” is a part of its own, so that a narrow card can leave it out', async () => {
  put(waiting('t1', { wanted: false }), waiting('t2', { at: TOMORROW }))
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  expect(card('t1').querySelector('.bold-ts-hand')!.textContent).toBe(' · You start it')
  expect(card('t2').querySelector('.bold-ts-hand')).toBeNull()
  expect(start().wanted).toBe(true)
})
