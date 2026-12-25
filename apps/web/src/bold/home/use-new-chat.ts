import { useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { useStreamQueryRefetch } from '../../data/query-client.ts'
import { homeQuery, newMainChat } from './home-queries.ts'

/** Begins Home anew (RT.U5-6): the new chat holds no words from outside. */
export function useNewChat() {
  const refetch = useStreamQueryRefetch(homeQuery)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function begin() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await newMainChat()
      await refetch()
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status < 500
          ? failure.message
          : 'Couldn’t begin a new chat. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return { begin, busy, error }
}
