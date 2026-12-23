import { CodeAskListSchema, CodeAskSchema, type CodeAsk, type CodeAskAnswer } from '@score/contract'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { useStream } from '../../data/query-client.ts'
import type { StreamSource } from '../../data/stream.ts'

// What Code asks a person: a push, a pull, a risky command (RT.U4-8). One list for the dialog, the terminal, Needs you and
// its badge, so an answer in one place closes the others.

export const ASKS = ['code', 'asks'] as const
export interface Asks {
  asks: readonly CodeAsk[]
  /** This browser may not read them, and one was made since: there may be something that waits. */
  hidden: boolean
}
/** `closed`: no question can be read here. A server without Code has none; a browser that isn't paired can't answer one. */
type Read = Asks & { closed: boolean }
const none = (hidden: boolean): Read => ({ asks: [], hidden, closed: true })

async function readAsks(signal: AbortSignal, before: Read | undefined): Promise<Read> {
  try {
    const { asks } = CodeAskListSchema.parse(await apiFetch('code/asks', { signal }))
    return { asks, hidden: false, closed: false }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return none(false)
    if (error instanceof ApiError && (error.status === 401 || error.status === 403))
      return none(before?.hidden ?? false)
    throw error
  }
}

const watched = new WeakMap<QueryClient, { count: number; end: () => void }>()
/** Reads the list again when an event says so; once for the window, however many places show it. */
function watch(client: QueryClient, stream: StreamSource): () => void {
  const known = watched.get(client)
  if (known) known.count += 1
  else {
    const anew = () => void client.invalidateQueries({ queryKey: ASKS })
    const ends = [
      stream.subscribe(({ type }) => {
        if (type !== 'code.ask.updated') return
        client.setQueryData<Read>(ASKS, (now) => (now?.closed ? { ...now, hidden: true } : now))
        anew()
      }),
      stream.onControl(({ first }) => {
        if (!first) anew()
      }),
    ]
    watched.set(client, { count: 1, end: () => ends.forEach((end) => end()) })
  }
  return () => {
    const now = watched.get(client)
    if (!now || --now.count > 0) return
    watched.delete(client)
    now.end()
  }
}

/** The open questions, and those closed in the last hour. The oldest first. */
export function useAsks() {
  const client = useQueryClient()
  const stream = useStream()
  useEffect(() => watch(client, stream), [client, stream])
  return useQuery({
    queryKey: ASKS,
    queryFn: ({ signal }) => readAsks(signal, client.getQueryData<Read>(ASKS)),
    ...{ retry: false, refetchOnWindowFocus: true },
  })
}

/** An ask that this window was just given, so that its card needn't wait for the list. */
export async function putAsk(client: QueryClient, ask: CodeAsk) {
  // A list that was read before this one was made would take it away again.
  await client.cancelQueries({ queryKey: ASKS })
  client.setQueryData<Read>(ASKS, (now) => ({
    ...{ hidden: false, closed: false },
    asks: [...(now?.asks ?? []).filter(({ id }) => id !== ask.id), ask],
  }))
  void client.invalidateQueries({ queryKey: ASKS })
}

type Choice = CodeAskAnswer['choice']
/** The one way an ask is answered: with the digest of the card that this component draws. */
export function useAnswer(ask: CodeAsk, onAnswered?: (choice: Choice) => void) {
  const client = useQueryClient()
  const [busy, setBusy] = useState<Choice | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** This window answered, and another one was first. */
  const [late, setLate] = useState(false)
  // The same answer again, when the first one's way back got lost, is one answer.
  const sent = useRef<{ choice: Choice | null; id: string }>({ choice: null, id: '' })
  async function answer(choice: Choice) {
    if (busy !== null || ask.state !== 'open') return
    setBusy(choice)
    setProblem(null)
    if (sent.current.choice !== choice) sent.current = { choice, id: newId() }
    try {
      const body = JSON.stringify({ choice, digest: ask.digest } satisfies CodeAskAnswer)
      const closed = CodeAskSchema.parse(
        await apiFetch(`code/asks/${encodeURIComponent(ask.id)}/answer`, {
          ...{ method: 'POST', body },
          headers: { 'Idempotency-Key': sent.current.id },
        }),
      )
      await putAsk(client, closed)
      onAnswered?.(choice)
    } catch (error) {
      const refused = error instanceof ApiError && error.status >= 400 && error.status < 500
      if (refused) sent.current = { choice: null, id: '' }
      setLate(refused && error.status === 409)
      setProblem(
        refused ? error.message : 'Score didn’t hear back, so this may not have arrived. Press it again.', // prettier-ignore
      )
      await client.invalidateQueries({ queryKey: ASKS })
    }
    setBusy(null)
  }
  return { busy, problem, late, answer }
}
