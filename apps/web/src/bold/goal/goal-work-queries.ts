import {
  GoalPlaceResponseSchema,
  GoalRemoteSchema,
  GoalWorkResponseSchema,
  LongWorkResponseSchema,
  type GoalPlaceResponse,
  type GoalWork,
  type LongWork,
  type StreamEvent,
} from '@score/contract'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { apiFetch } from '../../data/api.ts'
import {
  useOnReconnect,
  useStream,
  useStreamQuery,
  useStreamQueryRefetch,
} from '../../data/query-client.ts'
import { defineStreamQuery } from '../../data/resync.ts'

// What works on a goal, and where it would (decision 241; contract section 34).

const workQuery = (id: string | null) =>
  defineStreamQuery<GoalWork | null>({
    key: ['goal', id, 'work'],
    fetch: async (signal) => {
      if (id === null) return { asOfSeq: 0, data: null }
      const { asOfSeq, work } = GoalWorkResponseSchema.parse(
        await apiFetch(`goals/${encodeURIComponent(id)}/work`, signal ? { signal } : undefined),
      )
      return { asOfSeq, data: work }
    },
    types: [],
    reduce: (work) => work,
  })

const COPY_LOOK_MS = 2000
const isByPerson = (event: StreamEvent) =>
  event.type === 'message.deleted' ||
  (event.type === 'message.created' && event.data.author.kind === 'you')
/** Read again whenever the goal changes. Null: nothing is asked. */
export const useGoalWork = (id: string | null): GoalWork | null => useGoalWorkRead(id).work

/** `failed`: it couldn't be read. */
export function useGoalWorkRead(id: string | null): { work: GoalWork | null; failed: boolean } {
  const definition = useMemo(() => workQuery(id), [id])
  const again = useStreamQueryRefetch(definition)
  const stream = useStream()
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type === 'goal.changed' && event.data.id === id) void again()
        // What the person writes waits for the next step and changes nothing of the goal, so only the message tells of it.
        if (id !== null && isByPerson(event)) void again()
      }),
    [again, id, stream],
  )
  const { data, status } = useStreamQuery(definition)
  const work = data ?? null
  const runId = work?.now?.kind === 'agent' ? work.now.runId : null
  // Whether it stands still changes its run, not the goal.
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type === 'run.updated' && event.data.id === runId) void again()
      }),
    [again, runId, stream],
  )
  const isCopying = work?.now?.kind === 'packages'
  // How far a copy is doesn't change the goal, so nothing tells of it.
  useEffect(() => {
    if (!isCopying) return
    const timer = setInterval(() => void again(), COPY_LOOK_MS)
    return () => clearInterval(timer)
  }, [again, isCopying])
  return { work, failed: status === 'error' }
}

/** One round that is over. It never changes, so many of them in a chat read the goal once. */
export function useGoalRound(id: string, round: number) {
  const definition = useMemo(() => workQuery(id), [id])
  const again = useStreamQueryRefetch(definition)
  const { data, status } = useStreamQuery(definition)
  const found = data?.rounds.find((one) => one.round === round)
  const behind = data !== undefined && !found
  useEffect(() => {
    if (behind) void again()
  }, [again, behind])
  return {
    ...{ rounds: data?.rounds ?? [], round: found, failed: status === 'error' },
    findings: data?.findings ?? [],
  }
}

/**
 * Where it would work: asked once for each agent who may start and each folder, because Git has to look, and `again` after Git was set
 * up. `folder` says which one of `starts` it is. `pending`: there is no answer for this one yet.
 */
export function useGoalPlaceLook(
  id: string,
  { starts, folder, on }: { starts: string; folder: string; on: boolean },
): { place: GoalPlaceResponse | null; pending: boolean; again: () => Promise<void> } {
  const definition = useMemo(
    () =>
      defineStreamQuery<GoalPlaceResponse | null>({
        key: ['goal', id, 'place', on, starts, folder],
        fetch: async (signal) => ({
          asOfSeq: 0,
          data: on
            ? GoalPlaceResponseSchema.parse(
                await apiFetch(
                  `goals/${encodeURIComponent(id)}/place?${new URLSearchParams({ starts }).toString()}`,
                  signal ? { signal } : undefined,
                ),
              )
            : null,
        }),
        types: [],
        reduce: (place) => place,
      }),
    [folder, id, on, starts],
  )
  const again = useStreamQueryRefetch(definition)
  const { data, status } = useStreamQuery(definition)
  // Whoever comes back to a folder may have done something there since.
  const asked = useRef(definition)
  useEffect(() => {
    const isBack = asked.current !== definition && data !== undefined
    asked.current = definition
    if (isBack) void again()
  }, [again, data, definition])
  return { place: data ?? null, pending: on && status === 'pending', again }
}

/** Whether there is anywhere to push to. Null: not known yet; when nobody can tell, the push itself says what is wrong. */
export function useGoalRemote(id: string): boolean | null {
  const definition = useMemo(
    () =>
      defineStreamQuery<boolean>({
        key: ['goal', id, 'remote'],
        fetch: async (signal) => ({
          asOfSeq: 0,
          data: GoalRemoteSchema.parse(
            await apiFetch(
              `goals/${encodeURIComponent(id)}/remote`,
              signal ? { signal } : undefined,
            ),
          ).remote,
        }),
        types: [],
        reduce: (remote) => remote,
      }),
    [id],
  )
  const { data, status } = useStreamQuery(definition)
  return data ?? (status === 'error' ? true : null)
}

/** What a turn tells of itself: its steps and the commands beside it. Null: it tells nothing. */
export function useRunWork(runId: string | null): LongWork | null {
  const definition = useMemo(
    () =>
      defineStreamQuery<LongWork | null>({
        key: ['coding-run-work', runId],
        fetch: async (signal) => ({
          asOfSeq: 0,
          data:
            runId === null
              ? null
              : LongWorkResponseSchema.parse(
                  await apiFetch(
                    `coding-agents/runs/${encodeURIComponent(runId)}/work`,
                    signal ? { signal } : undefined,
                  ),
                ).work,
        }),
        types: [],
        reduce: (work) => work,
      }),
    [runId],
  )
  const again = useStreamQueryRefetch(definition)
  const stream = useStream()
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type === 'long-work.changed' && event.data.runId === runId) void again()
      }),
    [again, runId, stream],
  )
  useOnReconnect(useCallback(() => void (runId !== null && again()), [again, runId]))
  return useStreamQuery(definition).data ?? null
}
