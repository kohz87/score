import {
  AgentSummarySchema,
  type Approval,
  WatchOverviewSchema,
  WatchResponseSchema,
  type WatchFrame,
  type WatchOverviewItem,
  type WatchResponse,
  BotScreenStatusSchema,
} from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { apiFetch } from '../../data/api.ts'
import { readApprovalsPage } from '../../data/unread-approvals.ts'
import { defineStreamQuery } from '../../data/resync.ts'
import { useStream, useStreamQueryRefetch } from '../../data/query-client.ts'
import { addMarker, surfaceMarker, upsertFrame } from './watch-model.ts'
import { newId } from '../../data/ids.ts'

export type WatchData = Omit<WatchResponse, 'asOfSeq'>
const ACTIVE_RUN = ['queued', 'running', 'waiting_for_approval']

// Frames are upserted by seq (a terminal frame is re-emitted when it finishes); markers follow the frames.
// `from` anchors the frame window at a moment (older replays); null is the newest 500 frames.
export function watchQuery(agentId: string, from: number | null = null) {
  return defineStreamQuery<WatchData>({
    key: ['watch', agentId, from],
    async fetch(signal) {
      const { asOfSeq, ...data } = WatchResponseSchema.parse(
        await apiFetch(
          `agents/${encodeURIComponent(agentId)}/watch?limit=500${from === null ? '' : `&from=${from}`}`,
          { signal },
        ),
      )
      return { asOfSeq, data }
    },
    types: ['watch.frame', 'agent.updated', 'run.updated', 'approval.requested', 'gap.recorded'],
    reduce(data, event) {
      switch (event.type) {
        case 'watch.frame': {
          if (event.data.agentId !== agentId) return data
          const frame = event.data
          return {
            ...data,
            frames: upsertFrame(data.frames, frame, from === null ? 'newest' : 'oldest'),
            markers: addMarker(data.markers, {
              seq: frame.seq,
              at: frame.at,
              kind: surfaceMarker[frame.surface],
            }),
          }
        }
        case 'gap.recorded': {
          // Run-follower gaps carry the profile in their source ("run-sse:<profile>").
          if (!event.data.source.endsWith(`:${agentId}`)) return data
          const { from, to, reason } = event.data
          return { ...data, gaps: [...data.gaps, { from, to, reason }] }
        }
        case 'agent.updated': {
          if (event.data.id !== agentId) return data
          // The agent's status aggregates all its runs, so it (not one run's) says when it is idle.
          const status = event.data.status
          const live = status === 'idle' ? false : status === 'working' || status === 'waiting'
          return { ...data, agent: event.data, live: status === 'paused' ? data.live : live }
        }
        case 'run.updated':
          // One run ending says nothing about the agent's other runs; the agent.updated that follows decides.
          return event.data.agentId === agentId && ACTIVE_RUN.includes(event.data.status)
            ? { ...data, live: true }
            : data
        case 'approval.requested': {
          const last = data.frames.at(-1)
          if (event.data.agentId !== agentId || !last) return data
          // A question lands on the frame that was on screen when it was asked.
          const frame = [...data.frames].reverse().find((item) => item.at <= event.data.createdAt)
          return {
            ...data,
            markers: addMarker(data.markers, {
              seq: (frame ?? last).seq,
              at: event.data.createdAt,
              kind: 'asked',
            }),
          }
        }
        default:
          return data
      }
    },
  })
}

/** The newest recorded steps alone: enough to draw the desktop of a card (Screens), without a whole replay per agent. */
export function lastStepsQuery(agentId: string) {
  return defineStreamQuery<WatchFrame[]>({
    key: ['watch', 'last', agentId],
    async fetch(signal) {
      const { asOfSeq, frames } = WatchResponseSchema.parse(
        await apiFetch(`agents/${encodeURIComponent(agentId)}/watch?limit=30`, { signal }),
      )
      return { asOfSeq, data: frames }
    },
    types: ['watch.frame'],
    reduce: (frames, event) =>
      event.type === 'watch.frame' && event.data.agentId === agentId
        ? upsertFrame(frames, event.data)
        : frames,
  })
}

// The overview is a read model (thumbnails and what each agent is doing), so frames only say "read it again".
export function useWatchOverview(enabled = true): {
  items: WatchOverviewItem[] | undefined
  isError: boolean
} {
  const stream = useStream()
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        void queryClient.invalidateQueries({ queryKey: ['watch-overview'] })
      }, 1000)
    }
    const offEvents = stream.subscribe((event) => {
      if (event.type === 'watch.frame' || event.type === 'agent.updated') refresh()
    })
    const offControl = stream.onControl(({ resync }) => {
      if (resync) refresh()
    })
    return () => {
      offEvents()
      offControl()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [enabled, stream, queryClient])
  const query = useQuery({
    queryKey: ['watch-overview'],
    queryFn: async ({ signal }) =>
      WatchOverviewSchema.parse(await apiFetch('watch/overview', { signal })).items,
    retry: false,
    enabled,
  })
  return { items: query.data, isError: query.isError }
}

export function useAgentPause(agentId: string) {
  return useMutation({
    mutationFn: async (action: 'pause' | 'resume') =>
      AgentSummarySchema.parse(
        await apiFetch(`agents/${encodeURIComponent(agentId)}/${action}`, {
          method: 'POST',
          headers: { 'Idempotency-Key': newId() },
          body: '{}',
        }),
      ),
  })
}

// Every approval this agent is still waiting on, however old: the shared newest-50 list can push one out.
export function pendingApprovalsQuery(agentId: string) {
  return defineStreamQuery<Approval[]>({
    key: ['watch', 'pending-approvals', agentId],
    async fetch(signal) {
      const items: Approval[] = []
      let cursor: string | null = null
      let asOfSeq = 0
      for (let page = 0; page < 20; page++) {
        const params = new URLSearchParams({ status: 'pending', agent: agentId })
        if (cursor) params.set('cursor', cursor)
        const result = readApprovalsPage(await apiFetch(`approvals?${params}`, { signal }))
        // The first page fixes the snapshot point; later events replay on top of it.
        if (page === 0) asOfSeq = result.asOfSeq
        items.push(...result.items)
        cursor = result.nextCursor
        if (!cursor) break
      }
      return { asOfSeq, data: items }
    },
    types: ['approval.requested', 'approval.updated'],
    reduce(data, event) {
      if (event.type !== 'approval.requested' && event.type !== 'approval.updated') return data
      const approval = event.data
      if (approval.agentId !== agentId) return data
      const rest = data.filter((item) => item.id !== approval.id)
      return approval.status === 'pending' ? [approval, ...rest] : rest
    },
  })
}

/** The session the agent is on right now, read fresh because run events do not carry it. */
export async function fetchCurrentSession(agentId: string): Promise<string | null> {
  const { sessionId } = WatchResponseSchema.parse(
    await apiFetch(`agents/${encodeURIComponent(agentId)}/watch?limit=1`),
  )
  return sessionId
}

// A paused agent sends no status updates when its last run ends, so Watch would stay "live" forever: re-read it then.
export function useWatchLiveRefresh(agentId: string, from: number | null, paused: boolean) {
  const stream = useStream()
  const refetch = useStreamQueryRefetch(watchQuery(agentId, from))
  useEffect(() => {
    if (!paused) return
    // It may have ended in the same breath as the pause, before anybody listened here.
    void refetch()
    return stream.subscribe((event) => {
      if (
        event.type === 'run.updated' &&
        event.data.agentId === agentId &&
        !ACTIVE_RUN.includes(event.data.status)
      )
        void refetch()
    })
  }, [stream, refetch, agentId, paused])
}

/** The shared browser where an agent's id would be. No agent can have it: an id has no slash. */
export const SHARED_BROWSER = '/shared-browser'
/** The routes of one screen: an agent's, or the shared browser's own (contract section 27). */
export const screenPath = (agentId: string): string =>
  agentId === SHARED_BROWSER ? 'shared-browser' : `agents/${encodeURIComponent(agentId)}/bot-screen`

/** The agent's Bot Desktop (3.3.0), read-only. Polled by the caller; the frame URL changes only with `frameSeq`. */
export function botScreenQuery(agentId: string) {
  return {
    queryKey: ['bot-screen', agentId],
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      BotScreenStatusSchema.parse(await apiFetch(screenPath(agentId), { signal })),
    retry: false,
  }
}

export function botScreenFrameUrl(agentId: string, frameSeq: number | undefined): string {
  return `/api/${screenPath(agentId)}/frame?seq=${frameSeq ?? 0}`
}
