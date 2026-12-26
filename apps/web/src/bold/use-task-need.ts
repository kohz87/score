import type { TaskButton, TaskSummary } from '@score/contract'
import { useRef, useState } from 'react'
import { ApiError } from '../data/api.ts'
import { newId } from '../data/ids.ts'
import { failureText } from './bold-task-edit-model.ts'
import { patchTask, taskAction, useTaskRefresh } from './room/task-queries.ts'

type Sent = { button: TaskButton; at: string }
const REFUSED = (failure: unknown) =>
  failure instanceof ApiError && failure.status >= 400 && failure.status < 500

/**
 * The person's answer to what a task needs (RT.U5-6): one request at a time, for the task as it stands in the column they see. The
 * key is kept while the same answer is sent again, and renewed when the server refused it.
 */
export function useTaskNeed(task: TaskSummary) {
  const [busy, setBusy] = useState<TaskButton | null>(null)
  const [sent, setSent] = useState<Sent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const key = useRef({ of: '', id: '' })
  const refresh = useTaskRefresh()

  /** `seen`: the version whose text they read; the server goes on with no other one. */
  async function act(button: Exclude<TaskButton, 'start'>, words = '', to = '', seen?: string) {
    if (running.current) return
    running.current = true
    setBusy(button)
    setError(null)
    const of = JSON.stringify([button, words, to, task.updatedAt])
    if (key.current.of !== of) key.current = { of, id: newId() }
    try {
      // Who does it changes the version too; its text is still the one that they read.
      if (button === 'give' && seen === undefined) await patchTask(task.id, { assignee: to })
      else if (button === 'give')
        seen = (await patchTask(task.id, { assignee: to, seen })).updatedAt
      const action = button === 'give' ? 'unblock' : button
      await taskAction(task.id, action, words, key.current.id, task.column, seen)
      setSent({ button, at: task.updatedAt })
    } catch (failure) {
      if (REFUSED(failure)) key.current = { of: '', id: '' }
      setError(failureText(failure, 'send this'))
    } finally {
      running.current = false
      setBusy(null)
      refresh()
    }
  }
  return {
    act,
    busy,
    error,
    /** Until the task has moved: nothing is left to press. */
    sent: sent?.at === task.updatedAt ? sent.button : null,
  }
}
