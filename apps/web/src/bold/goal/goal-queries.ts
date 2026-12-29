import {
  GoalResponseSchema,
  OpenGoalResponseSchema,
  StartedGoalsResponseSchema,
  type GoalOrders,
  type GoalView,
  type StartedGoal,
} from '@score/contract'
import { useEffect, useMemo } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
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
  defineStreamQuery<{ goal: GoalView | null; last: string | null }>({
    key: ['goal', 'open', roomId, jobId, on],
    fetch: async (signal) => {
      if (!on) return { asOfSeq: 0, data: { goal: null, last: null } }
      const query = new URLSearchParams({ roomId, ...(jobId ? { jobId } : {}) }).toString()
      const { asOfSeq, goal, last } = OpenGoalResponseSchema.parse(
        await apiFetch(`goals?${query}`, signal ? { signal } : undefined),
      )
      return { asOfSeq, data: { goal, last } }
    },
    types: [],
    reduce: (found) => found,
  })

function useReadAgain<T>(
  definition: StreamQueryDefinition<T>,
  key: 'id' | 'roomId',
  /** Null: any goal. */
  value: string | null,
) {
  const again = useStreamQueryRefetch(definition)
  const stream = useStream()
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type !== 'goal.changed') return
        if (value === null || event.data[key] === value) void again()
      }),
    [again, key, stream, value],
  )
}

export function useGoal(id: string) {
  const definition = useMemo(() => goalQuery(id), [id])
  useReadAgain(definition, 'id', id)
  return useStreamQuery(definition)
}

function useChatGoals(roomId: string, jobId: string | null, on: boolean) {
  const definition = useMemo(() => openGoalQuery(roomId, jobId, on), [roomId, jobId, on])
  useReadAgain(definition, 'roomId', roomId)
  return useStreamQuery(definition).data
}
/** The goal that this chat works on, or whose card is still being filled in. */
export const useOpenGoal = (roomId: string, jobId: string | null, on: boolean) =>
  useChatGoals(roomId, jobId, on)?.goal ?? null
/** The newest goal that was started here, over or not. */
export const useLastGoal = (roomId: string, jobId: string | null) =>
  useChatGoals(roomId, jobId, true)?.last ?? null

const startedQuery = defineStreamQuery<StartedGoal[]>({
  key: ['goal', 'started'],
  fetch: async (signal) => {
    try {
      const { asOfSeq, goals } = StartedGoalsResponseSchema.parse(
        await apiFetch('goals/started', signal ? { signal } : undefined),
      )
      return { asOfSeq, data: goals }
    } catch (error) {
      // An older server has none.
      if (error instanceof ApiError && error.status === 404) return { asOfSeq: 0, data: [] }
      throw error
    }
  },
  types: [],
  reduce: (goals) => goals,
})

/** Every goal that was started and hasn't ended, from every chat. */
export function useStartedGoals() {
  useReadAgain(startedQuery, 'id', null)
  return useStreamQuery(startedQuery)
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
/** Who started has left the room: this one of the card has the goal from now on (decision 257). */
export const takeOver = (id: string, agentId: string) =>
  send(`${encodeURIComponent(id)}/take-over`, 'POST', { agentId })
export const actOnGoal = (id: string, act: 'stop' | 'go-on' | 'end') =>
  send(`${encodeURIComponent(id)}/${act}`, 'POST', {})
