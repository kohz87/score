import {
  GoalResponseSchema,
  OpenGoalResponseSchema,
  type GoalOrders,
  type GoalView,
} from '@score/contract'
import { useEffect, useMemo } from 'react'
import { apiFetch } from '../../data/api.ts'
import { useStream, useStreamQuery, useStreamQueryRefetch } from '../../data/query-client.ts'
import { defineStreamQuery, type StreamQueryDefinition } from '../../data/resync.ts'

// The goal of a chat (contract section 34). An event only says that something changed; whoever shows a goal reads it again.

const goalQuery = (id: string) =>
  defineStreamQuery<GoalView>({
    key: ['goal', id],
    fetch: async (signal) => {
      const { asOfSeq, goal } = GoalResponseSchema.parse(
        await apiFetch(`goals/${encodeURIComponent(id)}`, signal ? { signal } : undefined),
      )
      return { asOfSeq, data: goal }
    },
    types: [],
    reduce: (goal) => goal,
  })

/** `jobId` null: the room's own thread. Without `on` nothing is asked: no goal can be in that chat. */
const openGoalQuery = (roomId: string, jobId: string | null, on: boolean) =>
  defineStreamQuery<GoalView | null>({
    key: ['goal', 'open', roomId, jobId, on],
    fetch: async (signal) => {
      if (!on) return { asOfSeq: 0, data: null }
      const query = new URLSearchParams({ roomId, ...(jobId ? { jobId } : {}) }).toString()
      const { asOfSeq, goal } = OpenGoalResponseSchema.parse(
        await apiFetch(`goals?${query}`, signal ? { signal } : undefined),
      )
      return { asOfSeq, data: goal }
    },
    types: [],
    reduce: (goal) => goal,
  })

function useReadAgain<T>(
  definition: StreamQueryDefinition<T>,
  key: 'id' | 'roomId',
  value: string,
) {
  const again = useStreamQueryRefetch(definition)
  const stream = useStream()
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type === 'goal.changed' && event.data[key] === value) void again()
      }),
    [again, key, stream, value],
  )
}

export function useGoal(id: string) {
  const definition = useMemo(() => goalQuery(id), [id])
  useReadAgain(definition, 'id', id)
  return useStreamQuery(definition)
}

/** The goal that this chat works on, or whose card is still being filled in. */
export function useOpenGoal(roomId: string, jobId: string | null, on: boolean) {
  const definition = useMemo(() => openGoalQuery(roomId, jobId, on), [roomId, jobId, on])
  useReadAgain(definition, 'roomId', roomId)
  return useStreamQuery(definition).data ?? null
}

const send = async (path: string, method: 'POST' | 'PUT', body: object): Promise<GoalView> =>
  GoalResponseSchema.parse(await apiFetch(`goals/${path}`, { method, body: JSON.stringify(body) }))
    .goal

export const putGoal = (id: string, version: number, orders: GoalOrders) =>
  send(encodeURIComponent(id), 'PUT', { version, orders })
/** Start and a draft are of the card as it was read; Stop, Go on and End hold whatever it says. */
export const startGoal = (id: string, version: number) =>
  send(`${encodeURIComponent(id)}/start`, 'POST', { version })
export const draftGoal = (id: string, version: number) =>
  send(`${encodeURIComponent(id)}/draft`, 'POST', { version })
export const actOnGoal = (id: string, act: 'stop' | 'go-on' | 'end') =>
  send(`${encodeURIComponent(id)}/${act}`, 'POST', {})
