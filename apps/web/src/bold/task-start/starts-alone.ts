import type { TaskSummary } from '@score/contract'
import { hasTasks, hasTime, type StartForm } from './start-form.ts'

/** `key`: the task before it that begins without the person; null: its own time does. */
export type StartsAlone = { key: string | null; how: 'schedule' | 'outside' }

/**
 * How a task will begin when no person starts it at that moment; null: a person begins it. What began the first task of a chain
 * began all of it (decision 229), so the tasks before it are followed as far as they haven't begun.
 */
export function startsAlone(form: StartForm, tasks: readonly TaskSummary[]): StartsAlone | null {
  const known = new Map(tasks.map((task) => [task.id, task]))
  const found: StartsAlone[] = hasTime(form) ? [{ key: null, how: 'schedule' }] : []
  // A set grows while it is walked, and holds each task once.
  const before = new Set(hasTasks(form) ? form.after : [])
  for (const id of before) {
    const task = known.get(id)
    if (!task) continue
    const { key, start, began, hermesStatus } = task
    if (began && hermesStatus !== 'blocked' && start?.wanted !== false)
      found.push({ key, how: began })
    if (start?.at) found.push({ key, how: 'schedule' })
    for (const other of start?.after ?? []) before.add(other.id)
  }
  return found.find(({ how }) => how === 'outside') ?? found[0] ?? null
}
