import { NEED_BUTTONS, needButton, TASK_NEEDS, type TaskNeedKind } from '@score/contract'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import {
  boldTasksState as state,
  card,
  detailOf,
  mount,
  posts,
  task,
} from './BoldTasks-helpers.tsx'

// RT.U5-6: what a task needs, on its card and in its details, and what came out of one that is done.

const needing = (kind: TaskNeedKind, more: object = {}) =>
  task('t1', {
    ...{ by: 'score', column: 'needs_you', roomId: null },
    hermesStatus: kind === 'start' ? 'todo' : 'blocked',
    ...(kind === 'check' ? { column: 'in_review', hermesStatus: 'review' } : {}),
    note: kind === 'start' ? null : 'Red or blue?',
    need: { kind, why: `Why ${kind}.`, choices: kind === 'question' ? ['Red', 'Blue'] : [] },
    ...more,
  })
const open = async (summary: ReturnType<typeof task>, detail = {}) => {
  state.tasks = [summary]
  state.details.t1 = detailOf(summary, { body: 'Paint it.', ...detail })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'T1 Task t1' }))
  return screen.findByRole('dialog', { name: 'Task details' })
}
const block = () => screen.findByLabelText('Needs you', { selector: 'div' })
const bodies = () => posts().map((item) => JSON.parse(String(item.init!.body)) as unknown)
const press = (inside: HTMLElement, name: string) =>
  fireEvent.click(within(inside).getByRole('button', { name }))

test('U5-6f: every need shows its reason and exactly its own buttons, on the card too', async () => {
  for (const kind of TASK_NEEDS) {
    await open(needing(kind))
    const one = await block()
    expect(one.textContent, kind).toContain(`Why ${kind}.`)
    const names = within(one)
      .getAllByRole('button')
      .map(({ textContent }) => textContent)
      .filter((name) => !['Red', 'Blue'].includes(name!))
    expect(names, kind).toEqual(NEED_BUTTONS[kind].map((button) => needButton(kind, button)))
    const first = needButton(kind, NEED_BUTTONS[kind][0]!)
    expect(within(card('t1')).getByRole('button', { name: `${first}: Task t1` })).toBeTruthy()
    cleanup()
  }
})

test('a question: an offered answer is sent with one press, or the person writes their own', async () => {
  await open(needing('question'))
  press(await block(), 'Blue')
  await waitFor(() =>
    expect(bodies()).toEqual([{ action: 'answer', text: 'Blue', from: 'needs_you' }]),
  )
  cleanup()
  state.requests = []
  await open(needing('question'))
  const one = await block()
  const answer = within(one).getByRole<HTMLButtonElement>('button', { name: 'Answer' })
  expect(answer.disabled).toBe(true)
  fireEvent.change(within(one).getByLabelText('Or write your own answer'), {
    target: { value: 'Green' },
  })
  fireEvent.click(answer)
  await waitFor(() =>
    expect(bodies()).toEqual([{ action: 'answer', text: 'Green', from: 'needs_you' }]),
  )
})

test('Give to another agent changes who does it and starts it there', async () => {
  await open(needing('couldnt'))
  const one = await block()
  press(one, 'Give to another agent')
  const who = within(one).getByLabelText<HTMLSelectElement>('Who does it instead')
  expect([...who.options].map(({ value }) => value)).toEqual(['', 'lead', 'reviewer'])
  fireEvent.change(who, { target: { value: 'reviewer' } })
  press(one, 'Give and start')
  await within(one).findByRole('status')
  expect(bodies()).toEqual([{ action: 'unblock', from: 'needs_you' }])
  const patch = state.requests.find((item) => item.init?.method === 'PATCH')!
  expect(JSON.parse(String(patch.init!.body))).toEqual({ assignee: 'reviewer' })
})

test('U5-6g: Start is offered under the whole text, and starts the version that was read', async () => {
  const later = '2026-12-25T10:00:00.000Z'
  await open(needing('start'), { updatedAt: later })
  const one = await block()
  await within(one).findByText('Paint it.')
  press(one, 'Start')
  await waitFor(() =>
    expect(bodies()).toEqual([{ action: 'start', from: 'needs_you', seen: later }]),
  )
})

test('U5-6f: a done task shows its result first and has nothing to press; opening it takes the mark away', async () => {
  const done = task('t1', {
    ...{ by: 'score', column: 'done', hermesStatus: 'done', resultNew: true, jobId: null },
    note: 'It is **blue** now.',
  })
  state.tasks = [done]
  state.details.t1 = detailOf(done)
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  expect(within(card('t1')).getByText('New result')).toBeTruthy()
  expect(posts()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'T1 Task t1' }))
  const result = await screen.findByRole('region', { name: 'Result' })
  expect(within(result).getByText('blue').tagName).toBe('STRONG')
  expect(screen.queryByLabelText('Needs you', { selector: 'div' })).toBeNull()
  await waitFor(() => expect(bodies()).toEqual([{ action: 'opened' }]))
  const ask = within(result).getByRole<HTMLButtonElement>('button', { name: 'Ask for a change' })
  expect(ask.disabled).toBe(true)
  fireEvent.change(within(result).getByRole('textbox'), { target: { value: 'Lighter' } })
  fireEvent.click(ask)
  await waitFor(() =>
    expect(bodies()).toContainEqual({ action: 'request_changes', text: 'Lighter' }),
  )
  expect(screen.getByText('A comment alone starts nothing.')).toBeTruthy()
})

test('several finished ones are closed with one press, and one that changed meanwhile is named', async () => {
  const old = (id: string) => task(id, { ...needing('check'), id, key: id.toUpperCase(), title: `Task ${id}` }) // prettier-ignore
  state.tasks = [old('t1'), old('t2')]
  state.onAction = (id) =>
    id === 't2'
      ? new Response(JSON.stringify({ error: { code: 'conflict', message: 'It changed.' } }), {
          status: 409,
        })
      : new Response('{}')
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'Close finished ones (2)' }))
  fireEvent.click(screen.getByRole('button', { name: 'Close 2' }))
  await screen.findByText('Closed 1.')
  expect(screen.getByRole('alert').textContent).toBe('T2 Task t2: It changed.')
})
