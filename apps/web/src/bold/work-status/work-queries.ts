import {
  ChatWorkResponseSchema,
  HomeWorkResponseSchema,
  type ChatWork,
  type HomeWork,
  type StreamEvent,
} from '@score/contract'
import { useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import {
  StreamContext,
  useStream,
  useStreamQuery,
  useStreamQueryRefetch,
} from '../../data/query-client.ts'
import { defineStreamQuery } from '../../data/resync.ts'
import type { StreamClient } from '../../data/stream.ts'
import { onPerson, wasHereJustNow } from './person-here.ts'
import { saysNow } from './work-model.ts'

/** What was read, and when by this device's clock, which may differ from the server's. */
type Read<T> = T & { readAt: number }

/** What happens together is one reading… */
export const SOON_MS = 400
/** …and while much happens there is one in so long. */
export const EVERY_MS = 1_500

const TELLS = new Set<StreamEvent['type']>([
  ...(['run.updated', 'long-work.changed', 'work-status.changed', 'goal.changed'] as const),
  ...(['approval.requested', 'approval.updated'] as const),
  ...(['question.requested', 'question.updated', 'exchange.upserted', 'job.deleted'] as const),
  // A step began or ended. It comes often, so it counts only where a line says what an agent does now.
  'message.updated',
])

type Told = { users: number; stop: () => void }
const shared = new WeakMap<StreamClient, Map<string, Told>>()

/** Reads again soon after something happened, while the page can be seen; else once when it is seen again. */
function follow(
  stream: StreamClient,
  concerns: (event: StreamEvent) => boolean,
  again: () => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = -Infinity
  let missed = false
  const read = () => {
    timer = undefined
    missed = document.visibilityState === 'hidden'
    if (missed) return
    // Not by this device's clock: set back, it would put off the next reading for as long.
    last = performance.now()
    again()
  }
  const soon = () => {
    if (document.visibilityState === 'hidden') missed = true
    else timer ??= setTimeout(read, Math.max(SOON_MS, last + EVERY_MS - performance.now()))
  }
  const seen = () => {
    if (missed && timer === undefined) read()
  }
  const stops = [
    stream.subscribe((event) => {
      if (TELLS.has(event.type) && concerns(event)) soon()
    }),
    // After the connection was lost and is back: what was told meanwhile may never come.
    stream.onControl(({ frame, first }) => {
      if (frame.type === 'stream.hello' && !first) soon()
    }),
  ]
  document.addEventListener('visibilitychange', seen)
  return () => {
    for (const stop of stops) stop()
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', seen)
  }
}

/** Several places on the page show the same reading: it is read once for all of them. `key` null: nothing is followed. */
function useFollowed(
  key: string | null,
  concerns: (event: StreamEvent) => boolean,
  again: () => void,
) {
  const stream = useStream()
  useEffect(() => {
    if (key === null) return
    const all = shared.get(stream) ?? new Map<string, Told>()
    shared.set(stream, all)
    const told = all.get(key) ?? { users: 0, stop: follow(stream, concerns, again) }
    told.users += 1
    all.set(key, told)
    return () => {
      told.users -= 1
      if (told.users > 0) return
      told.stop()
      all.delete(key)
    }
  }, [again, concerns, key, stream])
}

const chatQuery = (roomId: string | null, jobId: string | null, all: boolean) =>
  defineStreamQuery<Read<ChatWork> | null>({
    key: ['work-status', roomId, jobId, all],
    fetch: async (signal) => {
      if (roomId === null) return { asOfSeq: 0, data: null }
      const which = { roomId, ...(jobId ? { jobId } : {}), ...(all ? { all: '1' } : {}) }
      try {
        const { asOfSeq, work } = ChatWorkResponseSchema.parse(
          await apiFetch(
            `work-status?${new URLSearchParams(which).toString()}`,
            signal ? { signal } : undefined,
          ),
        )
        return { asOfSeq, data: { ...work, readAt: Date.now() } }
      } catch (error) {
        // A chat that is gone.
        if (error instanceof ApiError && error.status === 404) return { asOfSeq: 0, data: null }
        throw error
      }
    },
    types: [],
    reduce: (work) => work,
  })

/** The work of one chat. Without a room nothing is asked. `all`: whole lists, and the earlier rounds of its goal. */
export function useChatWork(
  roomId: string | null,
  jobId: string | null,
  all = false,
): Read<ChatWork> | null {
  const definition = useMemo(() => chatQuery(roomId, jobId, all), [all, jobId, roomId])
  const again = useStreamQueryRefetch(definition)
  const queries = useContext(StreamContext)?.queries
  const concerns = useCallback(
    (event: StreamEvent) => {
      if (event.type === 'work-status.changed') return event.data.roomId === roomId
      if (event.type !== 'message.updated') return true
      const work = queries?.register(definition).getSnapshot().data
      const { roomId: where, parts } = event.data
      // The turns of a goal work in a room of their own.
      const isTold = (agent: ChatWork['agents'][number]) => agent.roomId === where && saysNow(agent)
      return parts !== undefined && work?.show === true && work.agents.some(isTold)
    },
    [definition, queries, roomId],
  )
  useFollowed(roomId === null ? null : JSON.stringify(definition.key), concerns, again)
  return useStreamQuery(definition).data ?? null
}

const homeWork = defineStreamQuery<Read<HomeWork>>({
  key: ['work-status', 'home'],
  fetch: async (signal) => {
    const { asOfSeq, home } = HomeWorkResponseSchema.parse(
      await apiFetch('work-status/home', signal ? { signal } : undefined),
    )
    return { asOfSeq, data: { ...home, readAt: Date.now() } }
  },
  types: [],
  reduce: (home) => home,
})
export function useHomeWork(): Read<HomeWork> | null {
  const queries = useContext(StreamContext)?.queries
  const concerns = useCallback(
    (event: StreamEvent) =>
      event.type !== 'message.updated' ||
      (event.data.parts !== undefined &&
        queries?.register(homeWork).getSnapshot().data?.lines.some(({ now }) => now !== undefined) === true), // prettier-ignore
    [queries],
  )
  useFollowed('home', concerns, useStreamQueryRefetch(homeWork))
  return useStreamQuery(homeWork).data ?? null
}

/**
 * The person has this chat before them, so what failed in it leaves Home. An open window isn't enough: only a sign of
 * somebody at it, while it can be seen, says so. Where nothing failed there is nothing to say, and looking sends nothing.
 */
export function useChatOpened(roomId: string | null, jobId: string | null): void {
  const work = useChatWork(roomId, jobId)
  const isRead = work !== null
  /** Which turns ended badly; another one is news again. */
  const failed = (work?.agents ?? [])
    .filter(({ state }) => state === 'failed' || state === 'restarted')
    .map(({ agentId, runId }) => `${agentId}:${runId}`)
    .sort()
    .join(' ')
  const byHand = useRef(false)
  useEffect(() => {
    // Whoever opened the chat just now did it by hand, however long it takes to read it.
    byHand.current = wasHereJustNow()
  }, [jobId, roomId])
  useEffect(() => {
    if (!isRead) return
    const isOpening = byHand.current
    byHand.current = false
    if (roomId === null || failed === '') return
    let isDue = true
    const tell = () => {
      if (!isDue || document.visibilityState !== 'visible') return
      isDue = false
      const body = JSON.stringify({ roomId, ...(jobId ? { jobId } : {}) })
      // Missed: the next time the chat is opened says it again.
      void apiFetch('work-status/opened', { method: 'POST', body }).catch(() => undefined)
    }
    if (isOpening) tell()
    return onPerson(tell)
  }, [failed, isRead, jobId, roomId])
}
