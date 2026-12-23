import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import {
  boldTasksState as state,
  card,
  column,
  detailOf,
  mount,
  posts,
  task,
} from './BoldTasks-helpers.tsx'

// Tasks that Score keeps (RT.R5-8): finished ones wait for the person, a refused drop says why, one waits for another.

const finished = () =>
  task('t1', {
    by: 'score',
    column: 'in_review',
    hermesStatus: 'review',
    note: 'The report is in the chat.',
  })
const sent = () =>
  posts().map((item) => [item.url, JSON.parse(String(item.init!.body)) as Record<string, unknown>])
const openFinished = async () => {
  state.tasks = [finished()]
  state.details.t1 = detailOf(state.tasks[0]!)
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'T1 Task t1' }))
  return screen.findByLabelText('Needs you', { selector: 'div' })
}

test('a finished task stands in Needs you with one line, and Done ends it once', async () => {
  const block = await openFinished()
  expect(within(column('Needs you')).getByText('Finished: look at it')).toBeTruthy()
  expect(card('t1').getAttribute('data-protected')).toBe('flex')
  expect(within(card('t1')).queryByText('In review')).toBeNull()
  expect(block.hasAttribute('data-protected')).toBe(true)
  expect(block.textContent).toContain('The report is in the chat.')
  // The one place for it: no second "Mark done" below.
  expect(screen.queryByRole('region', { name: 'Move it' })).toBeNull()
  const done = within(block).getByRole('button', { name: 'Done' })
  fireEvent.click(done)
  fireEvent.click(done)
  await waitFor(() => expect(sent()).toEqual([['/api/tasks/t1/actions', { action: 'complete' }]]))
})

test('Ask for changes needs words and sends them once', async () => {
  const block = await openFinished()
  const ask = within(block).getByRole<HTMLButtonElement>('button', { name: 'Ask for changes' })
  expect(ask.disabled).toBe(true)
  fireEvent.change(within(block).getByLabelText(/^What should change/), {
    target: { value: 'Shorter, please' },
  })
  // Both presses land before the page is drawn again.
  act(() => {
    ask.click()
    ask.click()
  })
  await within(block).findByText(/^Sent\./)
  expect(sent()).toEqual([
    ['/api/tasks/t1/actions', { action: 'request_changes', text: 'Shorter, please' }],
  ])
})

test('a Score task that is being worked on can’t be dragged', async () => {
  state.tasks = [task('t2', { by: 'score' })]
  mount()
  await screen.findByRole('button', { name: 'T2 Task t2' })
  expect(card('t2').getAttribute('draggable')).toBe('false')
})

test('the reason of a refused drop stands on the card', async () => {
  state.tasks = [task('t3')]
  mount()
  await screen.findByRole('button', { name: 'T3 Task t3' })
  fireEvent.dragStart(card('t3'))
  fireEvent.dragOver(column('To do'))
  fireEvent.dragEnd(card('t3'))
  expect(within(card('t3')).getByRole('status').textContent).toMatch(/doesn’t go back to To do/)
  expect(posts()).toHaveLength(0)
  fireEvent.dragStart(card('t3'))
  expect(within(card('t3')).queryByRole('status')).toBeNull()
  // Let go over the page, not over a column: nothing to say.
  fireEvent.dragOver(column('To do'))
  fireEvent.dragLeave(column('To do'), { relatedTarget: document.body })
  fireEvent.dragEnd(card('t3'))
  expect(within(card('t3')).queryByRole('status')).toBeNull()
})

test('a new task can wait for an open one of Score’s, and its details name it', async () => {
  state.tasks = [
    task('t1', { by: 'score', title: 'First', column: 'planned', hermesStatus: 'todo' }),
    task('t2', { title: 'Of Hermes' }),
    task('t-new', { by: 'score', title: 'Brand new', column: 'planned', hermesStatus: 'todo' }),
  ]
  state.details['t-new'] = detailOf(state.tasks[2]!, { dependsOn: ['t1'] })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'New task' }))
  const dialog = screen.getByRole('dialog', { name: 'New task' })
  const after = within(dialog).getByLabelText<HTMLSelectElement>(/^After another task/)
  expect([...after.options].map((item) => item.text)).toEqual([
    'It waits for none',
    'T1 First',
    'T-NEW Brand new',
  ])
  expect(within(dialog).getByRole('option', { name: 'Direct chat with builder' })).toBeTruthy()
  fireEvent.change(within(dialog).getByLabelText('What needs doing'), { target: { value: 'New' } })
  fireEvent.change(after, { target: { value: 't1' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }))
  await waitFor(() => expect(sent()).toHaveLength(1))
  expect(sent()[0]![1]).toMatchObject({ title: 'New', dependsOn: ['t1'] })
  const details = await screen.findByRole('dialog', { name: 'Task details' })
  expect((await within(details).findByText('Waits for')).nextSibling?.textContent).toBe('T1 First')
})
