import {
  AgentChatModelsSchema,
  ChatModelChangeSchema,
  ChatModelsResponseSchema,
  ModelChangedSchema,
  RoutinesPinnedSchema,
  type AgentChatModels,
  type AgentId,
  type ChatModel,
  type ChatModelChange,
  type ChatModelsResponse,
  type RoutinesPinned,
} from '@score/contract'
import { useEffect } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { defineStreamQuery, type StreamSnapshot } from '../../data/resync.ts'
import { useStream, useStreamQuery } from '../../data/query-client.ts'

const roomPath = (roomId: string) => `rooms/${encodeURIComponent(roomId)}/models`
const agentPath = (agentId: string) => `agents/${encodeURIComponent(agentId)}/chat-models`

export type RoomModels = Omit<ChatModelsResponse, 'asOfSeq'>

/**
 * One chat's models, kept live by `model.changed` (decision 182). Null: a chat that isn't made yet has none. The GET has no stream position of its own use, so a
 * replayed event only sets an agent's model to what it says, and replaying in order ends on the newest one.
 */
export function roomModelsQuery(roomId: string | null) {
  return defineStreamQuery<RoomModels>({
    key: ['bold', 'models', 'room', roomId],
    async fetch(signal) {
      if (roomId === null) return { asOfSeq: 0, data: { items: [] } }
      const { asOfSeq, items } = ChatModelsResponseSchema.parse(
        await apiFetch(roomPath(roomId), { signal }),
      )
      return { asOfSeq, data: { items } }
    },
    types: ['model.changed'],
    reduce(data, event) {
      if (event.type !== 'model.changed') return data
      if (roomId === null || event.data.roomId !== roomId) return data
      return { items: withModelChange(data.items, event.data) }
    },
  })
}

function withModelChange(items: ChatModel[], event: unknown): ChatModel[] {
  const { roomId, agentId, model, label } = ModelChangedSchema.parse(event)
  const isIt = (item: ChatModel) => item.roomId === roomId && item.agentId === agentId
  const others = items.filter((item) => !isIt(item))
  if (model === null) return others
  const known = items.find(isIt)
  const provider = known && known.model === model ? known.provider : null
  return [...others, { roomId, agentId, model, provider, label: label ?? model }]
}

/** Every chat's models in one read, for the tags in the list of chats (as `allEffortsQuery`). */
export const allModelsQuery = defineStreamQuery<ChatModel[]>({
  key: ['bold', 'models', 'all'],
  async fetch(signal) {
    const { asOfSeq, items } = ChatModelsResponseSchema.parse(
      await apiFetch('chat-models', { signal }),
    )
    return { asOfSeq, data: items }
  },
  types: ['model.changed'],
  reduce: (items, event) =>
    event.type === 'model.changed' ? withModelChange(items, event.data) : items,
})

export function useRoomModels(roomId: string | null) {
  return useStreamQuery(roomModelsQuery(roomId)).data ?? { items: [] }
}

/** The model an agent has in this chat, or null when it uses its own. */
export function chatModelOf(items: ChatModel[], agentId: string): ChatModel | null {
  return items.find((item) => item.agentId === agentId) ?? null
}

/** The same from what the page has read already: null when it hasn't yet. */
export const cachedChatModel = (
  queryClient: QueryClient,
  roomId: string,
  agentId: string,
): ChatModel | null =>
  chatModelOf(
    queryClient.getQueryData<StreamSnapshot<RoomModels>>(roomModelsQuery(roomId).key)?.data.items ??
      [],
    agentId,
  )

/** A one-off read, for a command that must act on the current value rather than what is on screen. */
export async function fetchRoomModels(roomId: string): Promise<ChatModelsResponse> {
  return ChatModelsResponseSchema.parse(await apiFetch(roomPath(roomId)))
}

export const agentChatModelsKey = (agentId: string) =>
  ['bold', 'agent-chat-models', agentId] as const

/** The chats where an agent runs another model than its own. */
export function useAgentChatModels(agentId: AgentId | null) {
  const stream = useStream()
  const queryClient = useQueryClient()
  // A chat's model changing (here or elsewhere) moves a row in or out of this list.
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type === 'model.changed')
          void queryClient.invalidateQueries({ queryKey: agentChatModelsKey(agentId ?? '') })
      }),
    [stream, queryClient, agentId],
  )
  return useQuery({
    queryKey: agentChatModelsKey(agentId ?? ''),
    enabled: Boolean(agentId),
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }): Promise<AgentChatModels> =>
      AgentChatModelsSchema.parse(await apiFetch(agentPath(agentId!), { signal })),
  })
}

/** Sets one agent's model in a chat; null goes back to its own. `replaced` is what Undo puts back. */
export async function putRoomModel(
  roomId: string,
  agentId: string,
  model: string | null,
  provider?: string | null,
  label?: string,
): Promise<ChatModelChange> {
  return ChatModelChangeSchema.parse(
    await apiFetch(`${roomPath(roomId)}/${encodeURIComponent(agentId)}`, {
      method: 'PUT',
      headers: { 'Idempotency-Key': newId() },
      body: JSON.stringify({
        model,
        ...(provider ? { provider } : {}),
        ...(label ? { label } : {}),
      }),
    }),
  )
}

/** Locks the repeating jobs that follow the agent's model onto the model it has now, before it is changed. */
export async function pinRoutines(agentId: string): Promise<RoutinesPinned> {
  return RoutinesPinnedSchema.parse(
    await apiFetch(`agents/${encodeURIComponent(agentId)}/routines/pin`, {
      method: 'POST',
      headers: { 'Idempotency-Key': newId() },
      body: JSON.stringify({}),
    }),
  )
}
