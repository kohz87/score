import type { TaskSummary } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { boldTasksState as state, card, detailOf, mount, posts, task } from './BoldTasks-helpers.tsx' // prettier-ignore
import { cardButtons, taskMoves } from './bold-tasks-model.ts'

// PLAN RT.A4, after its review: work that nobody has read (`readFirst`) starts nowhere but below its whole text, however it got there.

const SEEN = '2026-12-25T08:00:00.000Z'
const start = (more: object = {}) => ({ wanted: false, at: null, timezone: null, by: 'lead', rule: 'done', after: [], late: null, ...more }) // prettier-ignore
const unread = (id: string, more: object = {}) => {
  const one = task(id, {
    ...{ by: 'score', column: 'planned', roomId: null, hermesStatus: 'todo', readFirst: true },
    ...{ start: start(), updatedAt: SEEN, ...more },
  })
  state.details[id] = detailOf(one, { body: `All of ${id}.` })
  return one
}
const need = (kind: string) => ({ need: { kind, why: 'Why.', choices: ['Red'] }, column: 'needs_you', hermesStatus: 'blocked' }) // prettier-ignore
const bodies = () => posts().map((item) => JSON.parse(String(item.init!.body)) as unknown)
const names = (inside: HTMLElement) =>
  within(inside).getAllByRole('button').map(({ textContent }) => textContent) // prettier-ignore
const STARTS = ['start', 'start_now', 'unblock', 'restart', 'request_changes', 'answer']

test.each([
  ['planned', {}],
  ['planned with a time', { start: start({ at: '2099-01-01T00:00:00.000Z', wanted: true }) }],
  ['blocked', { column: 'needs_you', hermesStatus: 'blocked' }],
  ['in review', { column: 'in_review', hermesStatus: 'review' }],
  ['done', { column: 'done', hermesStatus: 'done' }],
  ...['question', 'partly', 'couldnt', 'failed', 'unclear', 'check', 'late', 'problem'].map(
    (kind) => [kind, need(kind)] as const,
  ),
] as [string, object][])('no move starts it without its text: %s', (_name, more) => {
  const one = unread('t1', more) as TaskSummary
  for (const move of taskMoves(one))
    if (STARTS.includes(move.action)) expect(move).toMatchObject({ asks: 'text' })
  for (const button of cardButtons(one)) expect(['answer', 'request_changes']).not.toContain(button)
})

test('one that was left: Start on the board opens its text, and the Start below that says what was read', async () => {
  state.tasks = [unread('t1')]
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  fireEvent.change(within(card('t1')).getByRole('combobox'), { target: { value: 'doing' } })
  const block = await screen.findByLabelText('Nobody has started it yet')
  await within(block).findByText('All of t1.')
  expect(posts()).toEqual([])
  expect(block.closest('[data-protected]')).not.toBeNull()
  fireEvent.click(within(block).getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(bodies()).toEqual([{ action: 'start', from: 'planned', seen: SEEN }]))
})

test('its details offer Start in that one place, and not before the text is there', async () => {
  state.tasks = [unread('t1', { start: start({ at: '2099-01-01T00:00:00.000Z' }) })]
  delete state.details['t1']
  mount('/b/tasks/t1')
  const block = await screen.findByLabelText('Nobody has started it yet')
  await within(block).findByText(/Couldn’t load the text/)
  for (const button of within(block).getAllByRole('button', { name: /^Start/ }))
    expect(button.hasAttribute('disabled')).toBe(true)
  expect(screen.getAllByRole('button', { name: 'Start now' })).toHaveLength(1)
  expect(screen.queryByRole('button', { name: 'Take the time off' })).toBeNull()
})

test('one that never began and stopped: Try again stands below its text, and no box starts it', async () => {
  state.tasks = [unread('t1', need('problem'))]
  mount('/b/tasks/t1')
  const block = await screen.findByLabelText('Needs you', { selector: 'div' })
  await within(block).findByText('All of t1.')
  expect(within(block).queryByRole('textbox')).toBeNull()
  expect(names(block)).not.toContain('Red')
  fireEvent.click(within(block).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(bodies()).toEqual([expect.objectContaining({ action: 'unblock', seen: SEEN })])) // prettier-ignore
})

test('a done one has no box to go on with it', async () => {
  state.tasks = [unread('t1', { column: 'done', hermesStatus: 'done', note: 'Not needed.' })]
  mount('/b/tasks/t1')
  await screen.findByRole('region', { name: 'Result' })
  expect(screen.queryByRole('button', { name: 'Ask for a change' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Reopen and start' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy()
})
