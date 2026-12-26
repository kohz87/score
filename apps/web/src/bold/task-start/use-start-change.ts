import type { TaskSummary, TaskWhen } from '@score/contract'
import { useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { failureText } from '../bold-task-edit-model.ts'
import { patchTask, useTaskRefresh } from '../room/task-queries.ts'

/** Another choice of when a task starts. What somebody changed meanwhile is never written over: the person looks again. */
export function useStartChange(task: TaskSummary) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const refresh = useTaskRefresh()
  async function save(
    when: TaskWhen,
    // Of what has to be read first only the text that stood there counts.
    seen = task.readFirst ? undefined : task.updatedAt,
  ): Promise<'saved' | 'changed' | 'failed'> {
    if (running.current) return 'failed'
    running.current = true
    setBusy(true)
    setError(null)
    try {
      await patchTask(task.id, { when, ...(seen === undefined ? {} : { seen }) })
      return 'saved'
    } catch (failure) {
      const changed = failure instanceof ApiError && failure.code === 'task_changed'
      setError(
        changed
          ? 'This task was changed meanwhile, so nothing was saved. Look at it and save again.'
          : failureText(failure, 'change when it starts'),
      )
      return changed ? 'changed' : 'failed'
    } finally {
      running.current = false
      setBusy(false)
      refresh()
    }
  }
  return { busy, error, save, setError }
}
export type StartChange = ReturnType<typeof useStartChange>
