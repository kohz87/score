import { useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { useStreamQueryRefetch } from '../../data/query-client.ts'
import { homeQuery, newMainChat } from './home-queries.ts'

/** Begins Home anew (RT.U5-6): the new chat holds no words from outside. */
export function useNewChat() {
  const refetch = useStreamQueryRefetch(homeQuery)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** False when it couldn't. */
  async function begin(): Promise<boolean> {
    if (busy) return false
    setBusy(true)
    setError(null)
    try {
      await newMainChat()
      await refetch()
      return true
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status < 500
          ? failure.message
          : 'Couldn’t begin a new chat. Try again.',
      )
      return false
    } finally {
      setBusy(false)
    }
  }
  return { begin, busy, error }
}
