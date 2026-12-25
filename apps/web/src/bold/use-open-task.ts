import { useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { boldTaskLink } from './bold-links.ts'

/** The history entry was made by a press on the board, so the board is the entry before it. */
const fromBoard = (state: unknown): boolean =>
  (state as { fromBoard?: unknown } | null)?.fromBoard === true

/**
 * The task whose details are open is the one in the address (`/b/tasks/:taskId`), so Back closes them and a reload or a link
 * opens them. Closing leaves no second entry of the board behind.
 */
export function useOpenTask() {
  const { taskId = null } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { key, search, state } = location
  /** The entry being left: its details are gone at once, and a second press goes nowhere. */
  const [leaving, setLeaving] = useState<string | null>(null)
  if (leaving !== null && leaving !== key) setLeaving(null)
  return {
    openId: leaving === key ? null : taskId,
    open(id: string) {
      if (id === taskId) return
      void navigate(
        { pathname: boldTaskLink(id), search },
        { replace: taskId !== null, state: { fromBoard: taskId === null || fromBoard(state) } },
      )
    },
    close() {
      if (taskId === null || leaving === key) return
      setLeaving(key)
      if (fromBoard(state)) void navigate(-1)
      else void navigate({ pathname: boldTaskLink(), search }, { replace: true })
    },
  }
}
