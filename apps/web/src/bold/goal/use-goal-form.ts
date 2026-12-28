import type { GoalOrders, GoalView } from '@score/contract'
import { hashKey } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import {
  opened,
  ordersOf,
  problemIn,
  takeDraft,
  type Filled,
  type Problem,
} from './goal-form-model.ts'
import { actOnGoal, draftGoal, putGoal, startGoal } from './goal-queries.ts'

/**
 * The button that was pressed is gone with what it began or ended: the keyboard goes on where the person writes. On a touch
 * screen that would bring up its keys.
 */
export function toMessageBox() {
  if (window.matchMedia?.('(pointer: coarse)').matches) return
  const box = document.querySelector<HTMLElement>('.bold-room-composer textarea')
  box?.focus({ preventScroll: true })
}

/** So long after the last key the card is kept. */
export const KEEP_MS = 500
const print = (orders: GoalOrders) => hashKey([orders])
const wordsOf = (error: unknown) =>
  error instanceof ApiError ? error.message : 'That didn’t work. Try again.'

/**
 * The card while it is written on. One that is being filled in is kept by itself, so it is there in the next window and
 * after a restart; a change of a goal that was started holds only once it is saved.
 */
export function useGoalForm(goal: GoalView, mode: 'fill' | 'change') {
  const [filled, setFilled] = useState<Filled>(() => opened(goal.orders, goal.round, new Date()))
  const [problem, setProblem] = useState<Problem | null>(null)
  const [busy, setBusy] = useState<'start' | 'draft' | 'save' | 'end' | null>(null)
  /** The card as the server has it, and what is on its way there. */
  const known = useRef({ version: goal.version, orders: goal.orders })
  const drafting = useRef(false)
  const sending = useRef<string | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const latest = useRef(filled)
  /** The card as it was put here: the same one still, and nobody has written on it. */
  const shown = useRef(filled)
  useEffect(() => {
    latest.current = filled
  }, [filled])

  const adopt = useCallback((next: GoalView) => {
    if (next.version < known.current.version) return
    known.current = { version: next.version, orders: next.orders }
    shown.current = opened(next.orders, next.round, new Date())
    setFilled(shown.current)
  }, [])

  const keep = useCallback(() => {
    const kept = queue.current.then(async () => {
      const orders = ordersOf(latest.current, new Date())
      const mine = print(orders)
      const { version } = known.current
      if (mine === print(known.current.orders)) return
      sending.current = mine
      try {
        const saved = await putGoal(goal.id, version, orders)
        if (saved.version >= known.current.version)
          known.current = { version: saved.version, orders: saved.orders }
      } catch (error) {
        // A draft came in between: once it is taken in, the card is kept again.
        if (!drafting.current && known.current.version === version) throw error
      } finally {
        sending.current = null
      }
    })
    queue.current = kept.catch(() => undefined)
    return kept
  }, [goal.id])

  // The card as another window left it, unless something is written here that isn't kept yet.
  useEffect(() => {
    const untouched = latest.current === shown.current
    if (goal.version <= known.current.version) {
      // The last round began while the card was open.
      const { rounds } = opened(goal.orders, goal.round, new Date())
      if (mode === 'change' && untouched && rounds !== latest.current.rounds) adopt(goal)
      return
    }
    const theirs = print(goal.orders)
    const mine = print(ordersOf(latest.current, new Date()))
    if (theirs === sending.current || theirs === mine)
      known.current = { version: goal.version, orders: goal.orders }
    else if (untouched || mine === print(known.current.orders)) adopt(goal)
  }, [adopt, goal, mode])

  const keeps = mode === 'fill'
  useEffect(() => {
    if (!keeps) return
    const timer = setTimeout(() => {
      keep().catch((error: unknown) => setProblem({ at: 'card', words: wordsOf(error) }))
    }, KEEP_MS)
    return () => clearTimeout(timer)
  }, [filled, keep, keeps])
  useEffect(
    () => () => {
      if (keeps) keep().catch(() => undefined)
    },
    [keep, keeps],
  )

  const act = async (what: NonNullable<typeof busy>, run: () => Promise<unknown>) => {
    setBusy(what)
    setProblem(null)
    try {
      await run()
      return true
    } catch (error) {
      setProblem({ at: 'card', words: wordsOf(error) })
      return false
    } finally {
      setBusy(null)
    }
  }
  const whole = () => {
    const found = problemIn(filled, goal.round)
    setProblem(found)
    return found === null
  }
  return {
    ...{ filled, problem, busy },
    write: (change: (filled: Filled) => Filled) => {
      setFilled(change)
      setProblem(null)
    },
    /** The card as the server has it, in place of what is written here. */
    readAgain: () => {
      adopt(goal)
      setProblem(null)
    },
    behind: () => goal.version > known.current.version,
    start: async () =>
      whole() &&
      act('start', async () => {
        await keep()
        await startGoal(goal.id, known.current.version)
      }),
    save: async () => whole() && act('save', keep),
    draft: async () => {
      if (!filled.orders.text.trim()) {
        setProblem({ at: 'text', words: 'Write a few words about what you want first.' })
        return false
      }
      return act('draft', async () => {
        await keep()
        const { version, orders } = known.current
        drafting.current = true
        const next = await draftGoal(goal.id, version)
          .finally(() => {
            drafting.current = false
          })
          .catch((error: unknown) => {
            // What was written meanwhile is kept all the same.
            void keep().catch(() => undefined)
            throw error
          })
        if (next.version >= known.current.version)
          known.current = { version: next.version, orders: next.orders }
        latest.current = takeDraft(orders, next.orders, latest.current, new Date())
        setFilled(latest.current)
        setProblem(null)
      })
    },
    end: () => act('end', () => actOnGoal(goal.id, 'end')),
  }
}
export type GoalForm = ReturnType<typeof useGoalForm>
