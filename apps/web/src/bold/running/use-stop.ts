import type { RunningItem } from '@score/contract'
import { useState } from 'react'
import { stopItem } from './running-queries.ts'

/** Ends one command or sub-agent. After a press it waits for the line to change. */
export function useStop(item: RunningItem) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  return {
    ...{ busy, problem },
    stop: () => {
      setBusy(true)
      setProblem(null)
      void stopItem(item).then((failed) => {
        setProblem(failed)
        // Ended: the news of it takes the button away.
        if (failed) setBusy(false)
      })
    },
  }
}
