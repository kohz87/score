import type { TaskColumn, TaskSummary } from '@score/contract'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../data/api.ts'
import { newId } from '../data/ids.ts'
import { failureText } from './bold-task-edit-model.ts'
import { boardColumn, placeOf, type BoardPlace, type TaskMove } from './bold-tasks-model.ts'
import { readTask, taskAction, useTaskRefresh } from './room/task-queries.ts'
import { NOT_STOPPED, untilEnded } from './task-stop.ts'

type MoveState = {
  busy: TaskMove | null
  /** Its work is being ended first; it still stands where it stood. */
  stopping: boolean
  /** Asked for, and the task has not changed column yet. */
  sent: TaskMove | null
  /** The status the server answered with. */
  status: string | null
  error: string | null
}
type Kept = MoveState & {
  /** The column it stood in. */
  from: string
  /** Where the board shows it until the server's answer has arrived there too. */
  shown: BoardPlace | null
  /** An error that just came is said wherever the task stands by then. */
  fresh: boolean
}
const STILL: MoveState = { busy: null, stopping: false, sent: null, status: null, error: null }

/** The list follows an answer within moments. After this the card stands where the list has it, whatever was asked. */
const SHOWN_MS = 4_000
const FRESH_MS = 15_000

function statusOf(answer: unknown): string | null {
  const status = (answer as { hermesStatus?: unknown } | null | undefined)?.hermesStatus
  return typeof status === 'string' ? status : null
}

/** Whether what was said about the task still fits where it stands. */
function counts(state: Kept, task: TaskSummary): boolean {
  const column = boardColumn(task)
  if (state.busy || state.fresh || state.from === column) return true
  // Asked for, and waiting in To do for its agent.
  return state.sent?.to === 'doing' && column === 'planned'
}

/**
 * Moving tasks, for the whole board: a drop, a card's choice and the buttons in the details are the same request, so a
 * task moves once at a time and says the same everywhere. The key is kept across retries and renewed after a 4xx.
 */
export function useTaskMover(
  tasks: readonly TaskSummary[],
  /** Opens the details, where the person says what should change or reads what would start. */
  onWords: (task: TaskSummary) => void,
) {
  const [states, setStates] = useState<Record<string, Kept>>({})
  const [asking, setAsking] = useState<{ task: TaskSummary; move: TaskMove } | null>(null)
  const keys = useRef<Record<string, string>>({})
  const running = useRef(new Set<string>())
  const timers = useRef(new Map<string, number>())
  const refresh = useTaskRefresh()
  useEffect(() => {
    const all = timers.current
    return () => all.forEach((timer) => window.clearTimeout(timer))
  }, [])

  // The task has moved on: what was said about its last move is not said again when it comes back to that column.
  const past = tasks.filter((task) => states[task.id] && !counts(states[task.id]!, task))
  if (past.length)
    setStates((now) => {
      const rest = { ...now }
      for (const { id } of past) delete rest[id]
      return rest
    })

  const kept = (task: TaskSummary) => {
    const state = states[task.id]
    return state && counts(state, task) ? state : null
  }

  function put(task: TaskSummary, state: Partial<Kept>, settleMs?: number) {
    window.clearTimeout(timers.current.get(task.id))
    setStates((now) => ({
      ...now,
      [task.id]: { ...STILL, shown: null, fresh: false, from: boardColumn(task), ...state },
    }))
    if (settleMs === undefined) return
    const settle = () =>
      setStates((now) =>
        now[task.id] ? { ...now, [task.id]: { ...now[task.id]!, shown: null, fresh: false } } : now,
      )
    timers.current.set(task.id, window.setTimeout(settle, settleMs))
  }

  async function post(task: TaskSummary, action: TaskMove['action'], from: TaskColumn) {
    const name = [task.id, action, from, task.updatedAt].join(' ')
    const key = (keys.current[name] ??= newId())
    try {
      const own = task.by === 'score'
      // What waits for a Start is started as it stood on the card.
      const seen = own && action === 'start' ? task.updatedAt : undefined
      const answer = await taskAction(task.id, action, undefined, key, own ? from : undefined, seen)
      delete keys.current[name]
      return statusOf(answer)
    } catch (failure) {
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500)
        delete keys.current[name]
      throw failure
    }
  }

  /** Ends the work and waits for that. Where the task stands then; null: the move is over, and `error` says why. */
  async function stopFirst(task: TaskSummary, move: TaskMove): Promise<TaskColumn | null> {
    const stay = (error: string) => {
      put(task, { error, fresh: true }, FRESH_MS)
      return null
    }
    put(task, { busy: move, stopping: true, shown: placeOf(task) })
    try {
      await post(task, 'stop', task.column)
    } catch (failure) {
      return stay(
        failure instanceof ApiError && failure.status === 409
          ? failure.message
          : 'Couldn’t stop the work, so nothing was moved. Try again.',
      )
    }
    const status = await untilEnded(() => readTask(task.id).then((now) => now.hermesStatus))
    if (status === null) return stay(NOT_STOPPED)
    // It had finished before the Stop came, or somebody moved it meanwhile.
    if (status !== 'todo') return stay('The work ended before it was stopped. Nothing was moved.')
    return 'planned'
  }

  async function run(task: TaskSummary, move: TaskMove) {
    if (running.current.has(task.id)) return
    running.current.add(task.id)
    try {
      const from = move.asks === 'stop' ? await stopFirst(task, move) : task.column
      if (from === null) return
      put(task, { busy: move, shown: move.to ?? null })
      // The Stop alone put it back in To do.
      const status = move.action === 'stop' ? 'todo' : await post(task, move.action, from)
      // It waits for other tasks or for the end of a pause: then it isn't in Doing soon.
      const waits = move.to === 'doing' && (status === 'todo' || status === 'scheduled')
      put(task, { sent: move, status, shown: waits ? null : (move.to ?? null) }, SHOWN_MS)
    } catch (failure) {
      put(task, { error: failureText(failure, 'move this task'), fresh: true }, FRESH_MS)
    } finally {
      running.current.delete(task.id)
      refresh()
    }
  }

  return {
    /** What was said about a task counts only while it stands where it stood. */
    stateOf: (task: TaskSummary): MoveState => kept(task) ?? STILL,
    /** Where the board shows it: at once where it was let go, and back when the server refuses. */
    placeOf: (task: TaskSummary): BoardPlace => {
      const state = kept(task)
      return state?.shown && (state.busy || state.sent) ? state.shown : placeOf(task)
    },
    moving: (task: TaskSummary) => Boolean(kept(task)?.busy ?? kept(task)?.shown),
    /** The one way in for a drop, a menu and a button: asks first where the move needs it. */
    choose(task: TaskSummary, move: TaskMove) {
      if (running.current.has(task.id)) return
      if (move.asks === 'words' || move.asks === 'text') onWords(task)
      else if (move.asks === 'stop') setAsking({ task, move })
      else void run(task, move)
    },
    /** A move that waits for the person's word on stopping the work. */
    asking,
    answer(stop: boolean) {
      setAsking(null)
      if (asking && stop) void run(asking.task, asking.move)
    },
  }
}
export type TaskMover = ReturnType<typeof useTaskMover>
