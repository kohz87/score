import { TasksSnapshotSchema, TaskSummarySchema, type TaskSummary } from '@score/contract'
import { apiFetch } from '../../data/api.ts'
import { defineStreamQuery } from '../../data/resync.ts'
import { needsPerson } from '../room/task-queries.ts'

/**
 * Only the tasks that wait on the person: every page reads this, so never the whole board. The server's
 * filter has the same rule as `needsPerson`. The key sits under `bold,tasks` so an answered task
 * refreshes it.
 */
export const needsTasksQuery = defineStreamQuery<TaskSummary[]>({
  key: ['bold', 'tasks', 'needs-you'],
  async fetch(signal) {
    const response = TasksSnapshotSchema.parse(await apiFetch('tasks?needsYou=true', { signal }))
    return { asOfSeq: response.asOfSeq, data: Object.values(response.columns).flat() }
  },
  types: ['task.upserted'],
  reduce(data, event) {
    if (event.type !== 'task.upserted') return data
    const task = TaskSummarySchema.parse(event.data)
    const rest = data.filter((item) => item.id !== task.id)
    return needsPerson(task) ? [...rest, task] : rest
  },
})
