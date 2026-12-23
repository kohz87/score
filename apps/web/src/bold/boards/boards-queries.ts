import {
  BoardListSchema,
  BoardSummarySchema,
  DirectChatsResponseSchema,
  McpAccessSchema,
  PostMessageResponseSchema,
  type AgentSummary,
  type BoardList,
  type McpAccess,
} from '@score/contract'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { useStream } from '../../data/query-client.ts'
import { agentCan } from '../agent-page/engine-sections.ts'
import { createDirectChat } from '../direct/direct-queries.ts'
import { currentChat } from '../direct/direct-model.ts'

// The list of boards, its three writes, and the agents that may draw (RT.U2-4).

export const boardLink = (boardId?: string) =>
  boardId ? `/b/boards/${encodeURIComponent(boardId)}` : '/b/boards'

const LIST = ['boards'] as const

export function useBoardList() {
  const stream = useStream()
  const queryClient = useQueryClient()
  useEffect(() => {
    const anew = () => void queryClient.invalidateQueries({ queryKey: LIST })
    const ends = [
      stream.subscribe((event) => {
        if (event.type === 'board.upserted') anew()
      }),
      // What happened without a connection isn't told again.
      stream.onControl(({ first }) => {
        if (!first) anew()
      }),
    ]
    return () => ends.forEach((end) => end())
  }, [stream, queryClient])
  return useQuery({
    queryKey: LIST,
    queryFn: async ({ signal }) =>
      BoardListSchema.parse(await apiFetch('boards', { signal })).boards,
  })
}

/** Makes, renames or deletes a board; the list has it at once. */
export function useBoardWrites() {
  const queryClient = useQueryClient()
  const change = (edit: (boards: BoardList['boards']) => BoardList['boards']) =>
    queryClient.setQueryData<BoardList['boards']>(LIST, (boards) => edit(boards ?? []))
  const write = (path: string, method: string, body?: unknown) =>
    apiFetch(path, {
      method,
      headers: { 'Idempotency-Key': newId() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return {
    async make(name: string) {
      const board = BoardSummarySchema.parse(await write('boards', 'POST', { name }))
      change((boards) => [...boards.filter(({ id }) => id !== board.id), board])
      return board
    },
    async rename(id: string, name: string) {
      const board = BoardSummarySchema.parse(
        await write(`boards/${encodeURIComponent(id)}`, 'PATCH', { name }),
      )
      change((boards) => boards.map((one) => (one.id === id ? board : one)))
    },
    async remove(id: string) {
      await write(`boards/${encodeURIComponent(id)}`, 'DELETE')
      change((boards) => boards.filter((one) => one.id !== id))
    },
  }
}

/** Both switches of Score's own tools are on, and the agent has a way to them. */
export const mayDraw = (agent: Pick<AgentSummary, 'engine' | 'runtime'>, access: McpAccess) =>
  access.enabled && access.writesEnabled && (agentCan(agent, 'ownProviders') || access.available)

export function useDrawers(agents: readonly AgentSummary[]) {
  const reads = useQueries({
    queries: agents.map((agent) => ({
      // The key of the agent page's own read, so that a switch turned there counts here at once.
      queryKey: ['team', 'mcp-access', agent.id],
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        McpAccessSchema.parse(
          await apiFetch(`agents/${encodeURIComponent(agent.id)}/mcp`, { signal }),
        ),
      retry: false,
    })),
  })
  return {
    drawers: agents.filter((agent, at) => {
      const access = reads[at]?.data
      return access !== undefined && mayDraw(agent, access)
    }),
    pending: reads.some((read) => read.isPending),
    /** Only when nothing could be read: otherwise the others are there to choose from. */
    error: reads.length && reads.every((read) => read.isError) ? reads[0]!.error : null,
    retry: () => reads.forEach((read) => void read.refetch()),
  }
}

/** An ordinary message in the agent's direct chat: limits, Stop, costs and history are those of any message. */
export async function askInDirectChat(agentId: string, text: string, key: string): Promise<void> {
  const { chats } = DirectChatsResponseSchema.parse(
    await apiFetch(`agents/${encodeURIComponent(agentId)}/direct`),
  )
  const { current } = currentChat(chats, null)
  const chat = current ?? (await createDirectChat(agentId))
  PostMessageResponseSchema.parse(
    await apiFetch(`rooms/${encodeURIComponent(chat.roomId)}/messages`, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ text, to: [agentId], jobId: chat.id }),
    }),
  )
}
