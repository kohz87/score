import type { PutHomeLookingRequest } from '@score/contract'
import { useRef, useState } from 'react'
import { putLooking } from '../home/looking-queries.ts'
import { settingProblem } from '../setting-problem.ts'

/** Saves one card as a whole, one after the other: the last choice is the one that stays, and a refused one goes back. */
export function useSaves<T>(
  saved: T,
  request: (next: T) => PutHomeLookingRequest,
  again: () => Promise<void>,
) {
  const [mine, setMine] = useState<{ value: T } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const line = useRef<Promise<void>>(Promise.resolve())
  const newest = useRef(0)
  function save(next: T, done?: () => void): void {
    const turn = ++newest.current
    const last = () => turn === newest.current
    setMine({ value: next })
    setProblem(null)
    setNotice('')
    line.current = line.current.then(async () => {
      // A newer choice holds this one too.
      if (!last()) return
      let refused: string | null = null
      try {
        await putLooking(request(next))
      } catch (error) {
        refused = settingProblem(error, 'This is gone. Open Settings again.').text
      }
      await again().catch(() => {})
      if (!last()) return
      setMine(null)
      setProblem(refused)
      if (refused === null) {
        setNotice('Saved.')
        done?.()
      }
    })
  }
  return { shown: mine ? mine.value : saved, busy: mine !== null, save, problem, notice }
}
