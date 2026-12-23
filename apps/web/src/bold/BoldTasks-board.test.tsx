import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import {
  at,
  boldTasksState as state,
  card,
  column,
  detailOf,
  mount,
  posts,
  room,
  task,
} from './BoldTasks-helpers.tsx'

const blocked = {
  column: 'needs_you',
  hermesStatus: 'blocked',
  badge: { kind: 'blocked', label: 'Needs a token' },
}
const optionsOf = (id: string) =>
  within(within(card(id)).getByRole('combobox'))
    .getAllByRole('option')
    .map((option) => option.textContent)
const sent = () =>
  posts().map((item) => [item.url, JSON.parse(String(item.init!.body)).action as string])

test('four columns with counts; a card has its title, agent and time, chip, place and chat', async () => {
  state.tasks = [
    task('t1', { progress: 0.6 }),
    task('t2', {
      column: 'planned',
      elapsedSec: null,
      badge: { kind: 'starts_after', label: 'Starts after T-1' },
    }),
    task('t3', { column: 'in_review', roomId: null }),
    task('t4', blocked),
    task('t5', { column: 'done', roomId: null, assignee: null }),
  ]
  state.details.t1 = detailOf(state.tasks[0]!)
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  expect(
    screen
      .getAllByRole('region')
      .map((item) => [
        item.getAttribute('aria-label'),
        within(item).getByRole('heading').textContent,
      ]),
  ).toEqual([
    ['To do', 'To do1'],
    ['Doing', 'Doing2'],
    ['Needs you', 'Needs you1'],
    ['Done', 'Done1'],
  ])
  expect(card('t1').textContent).toContain('builder · 14 min')
  expect(within(card('t1')).getByRole('link').getAttribute('href')).toBe('/b?room=room-a')
  expect(card('t2').textContent).toContain('Starts after T-1')
  // In review stands in Doing, with a chip.
  expect(within(column('Doing')).getByText('In review')).toBeTruthy()
  expect(within(card('t3')).getByRole('link').getAttribute('href')).toBe('/b?with=builder')
  // Nobody's task in no room has no chat to open.
  expect(within(card('t5')).queryByRole('link')).toBeNull()
  expect(card('t4').getAttribute('data-protected')).toBe('flex')
  const count = within(within(column('Needs you')).getByRole('heading')).getByText('1')
  expect(count.getAttribute('data-protected')).toBe('inline-flex')
  // The details hold what the card leaves out.
  fireEvent.click(screen.getByRole('button', { name: 'T1 Task t1' }))
  const details = screen.getByRole('dialog', { name: 'Task details' })
  expect(within(details).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('60')
  expect(details.textContent).toContain('T1')
  expect(details.textContent).toContain('Feed team')
})

test('a card’s menu holds the places it can go to, and choosing one asks once', async () => {
  state.tasks = [
    task('t1', { column: 'planned', hermesStatus: 'todo' }),
    task('t2'),
    task('t4', blocked),
    task('t5', { column: 'done' }),
  ]
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  expect(optionsOf('t1')).toEqual(['To do', 'Doing', 'Needs you'])
  expect(optionsOf('t2')).toEqual(['Doing', 'Needs you', 'Done'])
  expect(optionsOf('t4')).toEqual(['Doing', 'Needs you'])
  // Nothing leads on from Done, so it has no menu that does nothing.
  expect(within(card('t5')).queryByRole('combobox')).toBeNull()
  const place = within(card('t1')).getByRole('combobox', { name: 'Move T1 Task t1' })
  fireEvent.change(place, { target: { value: 'doing' } })
  fireEvent.change(place, { target: { value: 'needs_you' } })
  expect((await within(card('t1')).findByRole('status')).textContent).toBe(
    'Asked. It moves when builder begins.',
  )
  expect(sent()).toEqual([['/api/tasks/t1/actions', 'start']])
})

test('a card dragged onto a column asks for that move; a column it can’t go to takes no drop', async () => {
  state.tasks = [task('t2')]
  mount()
  await screen.findByRole('button', { name: 'T2 Task t2' })
  expect(card('t2').getAttribute('draggable')).toBe('true')
  fireEvent.dragStart(card('t2'))
  expect(column('Done').getAttribute('data-drop')).toBe('open')
  expect(column('To do').getAttribute('data-drop')).toBeNull()
  // fireEvent answers false when the page took the event.
  expect(fireEvent.dragOver(column('To do'))).toBe(true)
  fireEvent.drop(column('To do'))
  expect(posts()).toHaveLength(0)
  expect(fireEvent.dragOver(column('Done'))).toBe(false)
  fireEvent.drop(column('Done'))
  await waitFor(() => expect(sent()).toEqual([['/api/tasks/t2/actions', 'complete']]))
  expect(column('Done').getAttribute('data-drop')).toBeNull()
})

test('filters by agent, and shows the room filter only across two rooms', async () => {
  state.tasks = [task('t1'), task('t2', { assignee: 'lead' })]
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  expect(screen.queryByRole('combobox', { name: 'Filter by room' })).toBeNull()
  const filter = screen.getByRole('combobox', { name: 'Filter by agent' })
  fireEvent.change(filter, { target: { value: 'lead' } })
  expect(screen.queryByRole('button', { name: 'T1 Task t1' })).toBeNull()
  expect(screen.getByRole('button', { name: 'T2 Task t2' })).toBeTruthy()
  fireEvent.change(filter, { target: { value: 'reviewer' } })
  expect(screen.getByText('No tasks match this filter.')).toBeTruthy()
})

test('filters by room when tasks span two rooms', async () => {
  state.rooms = [room('room-a', 'Feed team'), room('room-b', 'Billing team')]
  state.tasks = [task('t1'), task('t2', { roomId: 'room-b' })]
  mount()
  await screen.findByRole('button', { name: 'T1 Task t1' })
  const filter = screen.getByRole('combobox', { name: 'Filter by room' })
  expect(within(filter).getByRole('option', { name: 'Billing team' })).toBeTruthy()
  fireEvent.change(filter, { target: { value: 'room-b' } })
  expect(screen.queryByRole('button', { name: 'T1 Task t1' })).toBeNull()
  expect(screen.getByRole('button', { name: 'T2 Task t2' })).toBeTruthy()
})

test('Done lists the newest and "Show more" the rest', async () => {
  state.tasks = Array.from({ length: 23 }, (_, index) =>
    task(`d${String(index).padStart(2, '0')}`, { column: 'done', updatedAt: at(index + 1) }),
  )
  mount()
  await screen.findByRole('button', { name: 'D00 Task d00' })
  const cards = () => within(column('Done')).getAllByRole('button', { name: /^D\d\d/ })
  expect(cards().map((item) => item.textContent)).toEqual(
    Array.from({ length: 8 }, (_, index) => `Task d0${index}`),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Show more (15)' }))
  expect(cards()).toHaveLength(23)
})

test('with no tasks the four columns stand, one line says how to begin, and no filter shows', async () => {
  mount()
  expect(await screen.findByText(/^No tasks yet\. Add one here/)).toBeTruthy()
  expect(screen.getAllByRole('region')).toHaveLength(4)
  expect(within(column('To do')).getByText(/^No tasks yet/)).toBeTruthy()
  expect(within(column('Done')).getByText('No tasks')).toBeTruthy()
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByText(/needs? you$/)?.closest('[data-protected]') ?? null).toBeNull()
})

test('every chip of a card has colours for the light look, "In review" too', () => {
  const css = readFileSync(join(import.meta.dirname, 'bold-tasks-cards.css'), 'utf8')
  // The plain chip is recoloured without a kind, so a chip added later is never dark on a light card.
  expect(css).toMatch(/:where\(\[data-look='light'\]\) \.bold-tb-badge \{\s*background: #dbe8fb/)
  expect(css).not.toMatch(/\.bold-tb-badge--\w+[^{]*\{[^}]*#/)
})
