import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import {
  hermesTaskUpdate,
  offTheBoard,
  projectedTasks,
  readProjectedTask,
  taskSummary,
} from '../tasks.ts'
import { hiddenHermesWork } from './copy-notes.ts'

/**
 * What boards that are open hear of a move or of the way back, at its end in the same transaction: the copies in `made`
 * come, originals that are hidden now go, and those that show again come back. `before`: the originals hidden at its start.
 */
export function boardChanges(
  sqlite: DatabaseSync,
  before: ReadonlySet<string>,
  made: readonly string[],
): DomainEventDraft[] {
  const after = hiddenHermesWork(sqlite).tasks
  const known = (ids: Iterable<string>) =>
    [...ids].flatMap((id) => readProjectedTask(sqlite, id) ?? [])
  return [
    ...known([...after].filter((id) => !before.has(id))).map(offTheBoard),
    ...known([...before].filter((id) => !after.has(id))).flatMap((task) =>
      hermesTaskUpdate(sqlite, task),
    ),
    ...projectedTasks(sqlite, undefined, [...made]).map((task) => ({
      type: 'task.upserted' as const,
      data: taskSummary(task),
    })),
  ]
}
