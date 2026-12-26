import type { AppHome } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { projectedTasks } from '../../domain/tasks.ts'

const MOST = 3
const DAY_MS = 86_400_000

/** What was finished within the last day, for the card on Home. Its words are read by `GET /tasks/:taskId`. */
export const newestResults = (sqlite: DatabaseSync, now: number): NonNullable<AppHome['results']> =>
  projectedTasks(sqlite, now)
    .flatMap(({ id, title, assignee, hermesStatus, completedAt }) =>
      hermesStatus === 'done' && completedAt && now - Date.parse(completedAt) < DAY_MS
        ? [{ taskId: id, title, agentId: assignee, doneAt: completedAt }]
        : [],
    )
    .sort((a, b) => b.doneAt.localeCompare(a.doneAt) || a.taskId.localeCompare(b.taskId))
    .slice(0, MOST)
