import { fireEvent, screen, within } from '@testing-library/react'
import type { TaskStart } from '@score/contract'
import { afterEach, beforeEach, vi } from 'vitest'
import { boldTasksState as state, detailOf, json, mount, posts, task } from '../BoldTasks-helpers.tsx' // prettier-ignore
import { coder } from '../bold-team-fixtures.ts'

// The Tasks page on a fixed day, with what is saved written down: for the tests of when a task starts.

const NOW = new Date('2026-12-25T10:00:00.000Z')
export const TOMORROW = '2026-12-26T09:00:00.000Z'
export const world = {
  patched: [] as { url: string; body: Record<string, unknown> }[],
  /** What the server says to each edit, in turn; then it takes them. */
  refuse: [] as (() => Response)[],
  coding: [] as unknown[],
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  Object.assign(world, { patched: [], refuse: [], coding: [] })
  const before = fetch
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    if (input === '/api/coding-agents') return Promise.resolve(json({ items: world.coding }))
    if (init?.method !== 'PATCH') return before(input, init)
    world.patched.push({
      url: input,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    })
    const answer = world.refuse.shift()
    return Promise.resolve(answer?.() ?? json(state.details[input.split('/').at(-1)!]))
  })
})
afterEach(() => vi.useRealTimers())

export const start = (change: Partial<TaskStart> = {}): TaskStart => ({
  ...{ wanted: true, at: null, timezone: null, by: 'you', rule: 'done', after: [], late: null },
  ...change,
})
export const codingAgent = (maySchedule: boolean) => ({
  ...coder,
  ...{ id: 'builder', name: 'builder', runtime: 'claude-code', maySchedule },
})
export const waiting = (
  id: string,
  change: Partial<TaskStart>,
  more: Record<string, unknown> = {},
) =>
  task(id, {
    ...{ by: 'score', column: 'planned', hermesStatus: 'todo', elapsedSec: null },
    ...{ start: start(change), ...more },
  })
export const put = (...tasks: ReturnType<typeof task>[]) => {
  state.tasks = tasks
  for (const one of tasks) state.details[one.id] = detailOf(one)
}
export const newTask = async () => {
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'New task' }))
  const dialog = within(screen.getByRole('dialog', { name: 'New task' }))
  fireEvent.change(dialog.getByLabelText('What needs doing'), { target: { value: 'Tidy up' } })
  return dialog
}
export const radio = (name: string) => screen.getByRole('radio', { name })
export const sent = () =>
  posts().map((one) => JSON.parse(String(one.init!.body)) as Record<string, unknown>)
