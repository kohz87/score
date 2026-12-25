import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import {
  boldTasksState as state,
  card,
  column,
  detailOf,
  hold,
  letGo,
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
    need: { kind: 'check', why: 'It is done. You wanted to look at the result.', choices: [] },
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

test('a finished task stands in Needs you with one line, and Looks good ends it once', async () => {
  const block = await openFinished()
  expect(within(column('Needs you')).getByText('The report is in the chat.')).toBeTruthy()
  expect(card('t1').getAttribute('data-protected')).toBe('flex')
  expect(within(card('t1')).queryByText('In review')).toBeNull()
  expect(block.hasAttribute('data-protected')).toBe(true)
  expect(block.textContent).toContain('The report is in the chat.')
  // The one place for it: no second "Mark done" below, only what the block doesn't have.
  const below = screen.getByRole('region', { name: 'Move it' })
  expect(
    within(below)
      .getAllByRole('button')
      .map((button) => button.textContent),
  ).toEqual(['Put back in To do'])
  const done = within(block).getByRole('button', { name: 'Looks good' })
  act(() => {
    done.click()
    done.click()
  })
  await waitFor(() =>
    expect(sent()).toEqual([['/api/tasks/t1/actions', { action: 'complete', from: 'in_review' }]]),
  )
})

test('Ask for a change needs words and sends them once', async () => {
  const block = await openFinished()
  const ask = within(block).getByRole<HTMLButtonElement>('button', { name: 'Ask for a change' })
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
    [
      '/api/tasks/t1/actions',
      { action: 'request_changes', text: 'Shorter, please', from: 'in_review' },
    ],
  ])
})

test('the reason of a refused drop stands on the card', async () => {
  state.tasks = [task('t3')]
  mount()
  await screen.findByRole('button', { name: 'T3 Task t3' })
  hold('t3', 'To do')
  letGo('To do')
  expect(within(card('t3')).getByRole('status').textContent).toMatch(/doesn’t go back to To do/)
  expect(posts()).toHaveLength(0)
  hold('t3', 'To do')
  expect(within(card('t3')).queryByRole('status')).toBeNull()
  // Let go over the page, not over a column: nothing to say.
  letGo('nowhere')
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
  fireEvent.click(within(dialog).getByRole('radio', { name: 'After other tasks' }))
  // Only what Score keeps can be waited for.
  const list = within(dialog).getByRole('list', { name: 'Tasks to wait for' })
  expect(
    within(list)
      .getAllByRole('checkbox')
      .map((one) => one.closest('label')!.textContent),
  ).toEqual(['T1First', 'T-NEWBrand new'])
  expect(within(dialog).getByRole('option', { name: 'Direct chat with builder' })).toBeTruthy()
  fireEvent.change(within(dialog).getByLabelText('What needs doing'), { target: { value: 'New' } })
  fireEvent.click(within(list).getByRole('checkbox', { name: /First/ }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }))
  await waitFor(() => expect(sent()).toHaveLength(1))
  expect(sent()[0]![1]).toMatchObject({
    title: 'New',
    when: { kind: 'wait', after: ['t1'], rule: 'done' },
  })
  const details = await screen.findByRole('dialog', { name: 'Task details' })
  expect((await within(details).findByText('Waits for')).nextSibling?.textContent).toBe('T1 First')
})
