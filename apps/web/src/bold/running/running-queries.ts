import {
  ChatRunningResponseSchema,
  LongWorkOutputSchema,
  type AgentSummary,
  type ChatRunning,
  type LongWorkOutput,
  type RunningItem,
} from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import {
  useOnReconnect,
  useStream,
  useStreamQuery,
  useStreamQueryRefetch,
} from '../../data/query-client.ts'
import { defineStreamQuery } from '../../data/resync.ts'
import { isCodingRuntime } from '../../routes/team/quota-view.ts'
import { keyOf, rowsOf } from './running-model.ts'

/** What runs in a chat, and when this device read it: its clock may differ from the server's. */
export type Running = ChatRunning & { readAt: number }

const AGAIN_MS = 400
/** So long a line that is done stays in sight. */
export const DONE_MS = 8_000

/** Only coding programs tell what runs beside their work. */
export const mayRun = (members: readonly AgentSummary[]) =>
  members.some((agent) => isCodingRuntime(agent.runtime))

const runningQuery = (roomId: string | null, jobId: string | null, all: boolean) =>
  defineStreamQuery<Running | null>({
    key: ['running', roomId, jobId, all],
    fetch: async (signal) => {
      if (roomId === null) return { asOfSeq: 0, data: null }
      const which = { roomId, ...(jobId ? { jobId } : {}), ...(all ? { over: '1' } : {}) }
      const query = new URLSearchParams(which).toString()
      try {
        const { asOfSeq, running } = ChatRunningResponseSchema.parse(
          await apiFetch(`coding-agents/at-work?${query}`, signal ? { signal } : undefined),
        )
        return { asOfSeq, data: { ...running, readAt: Date.now() } }
      } catch (error) {
        // A chat that is gone, or a Score without coding programs.
        if (error instanceof ApiError && error.status === 404) return { asOfSeq: 0, data: null }
        throw error
      }
    },
    types: [],
    reduce: (running) => running,
  })

/** `jobId` null: the room's own thread. Without a room nothing is asked. `all`: also what ended earlier. */
export function useChatRunning(
  roomId: string | null,
  jobId: string | null,
  all = false,
): Running | null {
  const definition = useMemo(() => runningQuery(roomId, jobId, all), [all, jobId, roomId])
  const again = useStreamQueryRefetch(definition)
  useOnReconnect(useCallback(() => void (roomId !== null && again()), [again, roomId]))
  const stream = useStream()
  useEffect(() => {
    if (roomId === null) return
    // The event doesn't say in which chat; several at once are one look.
    let soon: ReturnType<typeof setTimeout> | undefined
    const stop = stream.subscribe((event) => {
      if (event.type !== 'long-work.changed') return
      soon ??= setTimeout(() => {
        soon = undefined
        void again()
      }, AGAIN_MS)
    })
    return () => {
      stop()
      clearTimeout(soon)
    }
  }, [again, roomId, stream])
  return useStreamQuery(definition).data ?? null
}

/** The lines of the list. One that ends while somebody looks stays a moment. */
export function useRows(running: Pick<ChatRunning, 'items' | 'over'> | null): RunningItem[] {
  const [before, setBefore] = useState<ReadonlySet<string>>(new Set())
  const [just, setJust] = useState<ReadonlySet<string>>(new Set())
  const ran = running?.items.filter((one) => one.state === 'running').map(keyOf) ?? []
  const now = ran.join('\n')
  if (now !== [...before].join('\n')) {
    setBefore(new Set(ran))
    const ended = [...before].filter((key) => !ran.includes(key))
    if (ended.length > 0) setJust(new Set([...just, ...ended]))
  }
  useEffect(() => {
    if (just.size === 0) return
    const timer = setTimeout(() => setJust(new Set()), DONE_MS)
    return () => clearTimeout(timer)
  }, [just])
  return useMemo(() => (running ? rowsOf(running, just) : []), [just, running])
}

/** The server's time now, a few times a minute. */
export function useServerNow(running: { at: string; readAt: number } | null, on: boolean): number {
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => setNow(Date.now()), 5_000)
    return () => clearInterval(timer)
  }, [on])
  if (!running) return now
  return Date.parse(running.at) + Math.max(0, now - running.readAt)
}

const task = ({ runId, id }: RunningItem) =>
  `coding-agents/runs/${encodeURIComponent(runId)}/tasks/${encodeURIComponent(id)}`
const post = (path: string) => apiFetch(path, { method: 'POST', body: '{}' })

/** Ends this one alone. A sentence: why it didn't. */
export async function stopItem(item: RunningItem): Promise<string | null> {
  try {
    await post(`${task(item)}/stop`)
    return null
  } catch (error) {
    return error instanceof ApiError ? error.message : 'Couldn’t stop it. Try again.'
  }
}
export const itemSeen = (item: RunningItem) => post(`${task(item)}/seen`)

const LIVE_MS = 1_500
/** The end of what it wrote, read again while it runs, and once more when it has ended. Null: Score has nothing of it. */
export function useItemOutput({ runId, id, state }: RunningItem) {
  const path = `coding-agents/runs/${encodeURIComponent(runId)}/commands/${encodeURIComponent(id)}/output`
  return useQuery<LongWorkOutput | null>({
    queryKey: ['running-output', runId, id, state],
    queryFn: async ({ signal }) => {
      try {
        return LongWorkOutputSchema.parse(await apiFetch(path, { signal }))
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null
        throw error
      }
    },
    placeholderData: (before) => before,
    refetchInterval: state === 'running' ? LIVE_MS : false,
    gcTime: 0,
    staleTime: 0,
  })
}
