import {
  PostMessageResponseSchema,
  RoomSchema,
  type AgentSummary,
  type Room,
} from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { apiFetch } from '../../../data/api.ts'
import { newId } from '../../../data/ids.ts'
import { useStreamQuery } from '../../../data/query-client.ts'
import type { StreamSnapshot } from '../../../data/resync.ts'
import { roomsQuery } from '../../../routes/chat/queries.ts'
import type { RunEffort, RunModel } from '../../efforts/EffortControl.tsx'
import { runEffortCommand } from '../../efforts/effort-command.ts'
import { runModelCommand } from '../../models/model-command.ts'

// The chats a board has, one with each agent that was asked there (RT.U3-15). The model and the effort chosen in the bar are
// those of that chat, so they hold for this board and nowhere else.

type Rooms = { rooms: Room[] }

export function useBoardChats(boardId: string): readonly Room[] {
  const rooms = useStreamQuery(roomsQuery).data?.rooms
  return useMemo(() => (rooms ?? []).filter((room) => room.boardId === boardId), [rooms, boardId])
}

export const chatWith = (chats: readonly Room[], agentId: string): Room | undefined =>
  chats.find((room) => room.leadAgentId === agentId)

/** What the bar does in these chats. The first ask, or the first choice of a model, makes the chat. */
export function useBoardChatActs(
  boardId: string,
  chats: readonly Room[],
  say: (words: string) => void,
) {
  const queryClient = useQueryClient()

  async function chatOf(agentId: string): Promise<string> {
    const known = chatWith(chats, agentId)
    if (known) return known.id
    const room = RoomSchema.parse(
      await apiFetch(`boards/${encodeURIComponent(boardId)}/chats`, {
        method: 'POST',
        headers: { 'Idempotency-Key': newId() },
        body: JSON.stringify({ agentId }),
      }),
    )
    // The stream tells it too; here it is known at once.
    queryClient.setQueryData<StreamSnapshot<Rooms>>(roomsQuery.key, (now) =>
      !now || now.data.rooms.some(({ id }) => id === room.id)
        ? now
        : { ...now, data: { ...now.data, rooms: [...now.data.rooms, room] } },
    )
    return room.id
  }
  const run =
    (command: typeof runModelCommand) =>
    async (agent: AgentSummary, args: string, provider?: string) => {
      // Without a chat it has its own already.
      if (args === 'default' && !chatWith(chats, agent.id)) return
      const roomId = await chatOf(agent.id)
      await command({
        ...{ roomId, roomKind: 'direct', agent, args, queryClient, say },
        ...(provider === undefined ? {} : { provider }),
      })
    }
  return {
    runModel: run(runModelCommand) satisfies RunModel,
    runEffort: run(runEffortCommand) satisfies RunEffort,
    /** An ordinary message: limits, Stop, costs and history are those of any message. */
    async ask(agentId: string, text: string, key: string, given: string): Promise<void> {
      const roomId = await chatOf(agentId)
      PostMessageResponseSchema.parse(
        await apiFetch(`rooms/${encodeURIComponent(roomId)}/messages`, {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          body: JSON.stringify({ text, to: [agentId], given }),
        }),
      )
    },
  }
}
