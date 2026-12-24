import { useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { useStreamQueryRefetch } from '../../data/query-client.ts'
import { chooseMain, homeQuery } from './home-queries.ts'

/** Chooses the main agent, or none: what is on its way, and why it didn't work. */
export function useChooseMain() {
  const refetch = useStreamQueryRefetch(homeQuery)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function choose(agentId: string | null): Promise<boolean> {
    if (busy) return false
    setBusy(true)
    setError(null)
    try {
      await chooseMain(agentId)
      await refetch()
      return true
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'That didn’t work. Try again.')
      return false
    } finally {
      setBusy(false)
    }
  }
  return { choose, busy, error }
}
