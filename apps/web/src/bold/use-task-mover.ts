import type { TaskSummary } from '@score/contract'
import { useRef, useState } from 'react'
import { ApiError } from '../data/api.ts'
import { newId } from '../data/ids.ts'
import { failureText } from './bold-task-edit-model.ts'
import { boardColumn, type TaskMove } from './bold-tasks-model.ts'
import { taskAction, useTaskRefresh } from './room/task-queries.ts'

type MoveState = {
  busy: TaskMove | null
  /** Asked for, and the task has not changed column yet. */
  sent: TaskMove | null
  error: string | null
}
const STILL: MoveState = { busy: null, sent: null, error: null }

/**
 * Moving tasks, for the whole board: a drop, a card's choice and the buttons in the details are the same request, so a
 * task moves once at a time and says the same everywhere. The key is kept across retries and renewed after a 4xx.
 */
export function useTaskMover() {
  const [states, setStates] = useState<Record<string, MoveState & { from: string }>>({})
  const keys = useRef<Record<string, string>>({})
  const running = useRef(new Set<string>())
  const refresh = useTaskRefresh()

  /** What was said about a task counts only while it stands where it stood. */
  function stateOf(task: TaskSummary): MoveState {
    const state = states[task.id]
    return state && (state.busy || state.from === boardColumn(task)) ? state : STILL
  }

  async function run(task: TaskSummary, move: TaskMove) {
    if (running.current.has(task.id)) return
    running.current.add(task.id)
    const from = boardColumn(task)
    const put = (state: Partial<MoveState>) =>
      setStates((now) => ({ ...now, [task.id]: { ...STILL, ...state, from } }))
    const name = `${task.id} ${move.action}`
    const key = (keys.current[name] ??= newId())
    put({ busy: move })
    try {
      await taskAction(task.id, move.action, undefined, key)
      delete keys.current[name]
      put({ sent: move })
      refresh()
    } catch (failure) {
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500)
        delete keys.current[name]
      put({ error: failureText(failure, `${move.label.toLowerCase()} this task`) })
    } finally {
      running.current.delete(task.id)
    }
  }
  return { stateOf, run }
}
export type TaskMover = ReturnType<typeof useTaskMover>
