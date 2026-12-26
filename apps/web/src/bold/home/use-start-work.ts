import type { TaskSummary } from '@score/contract'
import { useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { readTask, taskAction, useTaskRefresh } from '../room/task-queries.ts'
import { startsByPerson } from './home-model.ts'

/**
 * Starts work that waits for the person, as the Tasks page does. `seen` is the version they read: the server starts no other one.
 * Pressing twice, here or on two devices, starts it once. `say` puts a line into the chat, for when the card itself is gone.
 */
export function useStartWork(
  task: TaskSummary,
  say: (text: string) => void,
  readAgain: () => void,
) {
  const refresh = useTaskRefresh()
  const key = useRef({ press: '', id: '' })
  const running = useRef(false)
  const [pressed, setPressed] = useState(false)
  /** The version that was started: until the card hears of it, nothing is left to press. */
  const [begun, setBegun] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function explain(failure: unknown): Promise<void> {
    if (!(failure instanceof ApiError) || ![404, 409].includes(failure.status)) {
      setError('Couldn’t start it. Try again.')
      return
    }
    const now = await readTask(task.id).catch((reason: unknown) =>
      reason instanceof ApiError && reason.status === 404 ? null : undefined,
    )
    if (now === undefined) setError('Couldn’t start it. Try again.')
    else if (now === null || now.hermesStatus === 'archived')
      say(`“${task.title}” was deleted, so nothing was started.`)
    else if (startsByPerson(now)) {
      setError(failure.message)
      readAgain()
    } else say(`“${now.title}” had moved on already. Its card shows how it stands.`)
  }

  /** `start_now`: without the time or the tasks it waits for. */
  async function start(seen: string, action: 'start' | 'start_now' = 'start'): Promise<boolean> {
    if (running.current) return false
    running.current = true
    setPressed(true)
    setError(null)
    // The same press sent again after a lost answer is the same one for the server.
    const press = `${action} ${seen}`
    if (key.current.press !== press) key.current = { press, id: newId() }
    try {
      await taskAction(task.id, action, undefined, key.current.id, task.column, seen)
      setBegun(task.updatedAt)
      return true
    } catch (failure) {
      if (failure instanceof ApiError && failure.status < 500) key.current = { press: '', id: '' }
      await explain(failure)
      return false
    } finally {
      setPressed(false)
      running.current = false
      refresh()
    }
  }
  return { start, busy: pressed || begun === task.updatedAt, error }
}
