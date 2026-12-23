import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { apiFetch } from '../../data/api.ts'
import { screenPath } from '../../routes/watch/watch-queries.ts'

/** "Try again" for a screen that ended three times: it may start once more, when the agent needs it. */
export function useTryAgain(agentId: string) {
  const client = useQueryClient()
  const [problem, setProblem] = useState<string | null>(null)
  return {
    problem,
    async tryAgain() {
      setProblem(null)
      try {
        await apiFetch(`${screenPath(agentId)}/try-again`, { method: 'POST' })
      } catch {
        setProblem('That didn’t work. Try again in a moment.')
      }
      await client.invalidateQueries({ queryKey: ['bot-screen', agentId] })
    },
  }
}
