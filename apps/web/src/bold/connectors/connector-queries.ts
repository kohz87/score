import {
  McpServerSchema,
  McpServersResponseSchema,
  McpToolSchema,
  type CreateMcpServerRequest,
  type McpServer,
  type McpTool,
  type PatchMcpServerRequest,
  type PutMcpToolLevelRequest,
  type RunMcpToolsRequest,
} from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'

// The outside MCP servers of Score's own agents (contract section 24).

const pathOf = (id: string) => `mcp-servers/${encodeURIComponent(id)}`
const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Idempotency-Key': newId() },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})

export const connectorsQuery = {
  queryKey: ['mcp-servers'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    McpServersResponseSchema.parse(await apiFetch('mcp-servers', { signal })).items,
}
export const useConnectors = () => useQuery(connectorsQuery)

/** Puts one server's answer into the list, so what is on screen is what the server stored. */
export function useKeepConnector() {
  const client = useQueryClient()
  return (server: McpServer) =>
    client.setQueryData<McpServer[]>(connectorsQuery.queryKey, (now) =>
      now?.some((item) => item.id === server.id)
        ? now.map((item) => (item.id === server.id ? server : item))
        : [...(now ?? []), server],
    )
}

export function useConnectorAgents() {
  const client = useQueryClient()
  const keep = useKeepConnector()
  return useMutation({
    mutationFn: async ({ id, agentIds }: { id: string; agentIds: string[] }) =>
      McpServerSchema.parse(await apiFetch(`${pathOf(id)}/agents`, send('PUT', { agentIds }))),
    onSuccess: keep,
    onError: () => client.invalidateQueries({ queryKey: connectorsQuery.queryKey }),
  })
}
export function useTestConnector() {
  const client = useQueryClient()
  const keep = useKeepConnector()
  return useMutation({
    mutationFn: async (id: string) =>
      McpServerSchema.parse(await apiFetch(`${pathOf(id)}/test`, send('POST', {}))),
    onSuccess: keep,
    // What a program wrote before it ended is on its page.
    onError: () => client.invalidateQueries({ queryKey: connectorsQuery.queryKey }),
  })
}
export function useRemoveConnector() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiFetch(pathOf(id), send('DELETE')),
    onSettled: () => client.invalidateQueries({ queryKey: connectorsQuery.queryKey }),
  })
}

export function useForgetAnswered() {
  const client = useQueryClient()
  const keep = useKeepConnector()
  return useMutation({
    mutationFn: async ({ id, question }: { id: string; question: string }) =>
      McpServerSchema.parse(
        await apiFetch(`${pathOf(id)}/answered/${encodeURIComponent(question)}`, send('DELETE')),
      ),
    onSuccess: keep,
    onError: () => client.invalidateQueries({ queryKey: connectorsQuery.queryKey }),
  })
}

// Plain functions, not mutations: React Query keeps what a mutation was called with, and a token or a password must not be
// in any cache.
export const addConnector = async (body: CreateMcpServerRequest): Promise<McpServer> =>
  McpServerSchema.parse(await apiFetch('mcp-servers', send('POST', body)))
export const changeConnector = async (
  id: string,
  body: PatchMcpServerRequest,
): Promise<McpServer> => McpServerSchema.parse(await apiFetch(pathOf(id), send('PATCH', body)))
export const setToolLevel = async (
  id: string,
  name: string,
  body: PutMcpToolLevelRequest,
): Promise<McpTool> =>
  McpToolSchema.parse(
    await apiFetch(`${pathOf(id)}/tools/${encodeURIComponent(name)}`, send('PUT', body)),
  )
export const runTools = async (id: string, body: RunMcpToolsRequest): Promise<McpServer> =>
  McpServerSchema.parse(await apiFetch(`${pathOf(id)}/tools`, send('PUT', body)))
/** The server as it is now, from the refusal of a choice made for older tools. */
export function newerServer(error: unknown): McpServer | null {
  if (!(error instanceof ApiError) || error.code !== 'conflict') return null
  return McpServerSchema.safeParse(error.details).data ?? null
}
/** The tool as it is now, from the refusal of a level that was meant for an older one. */
export function newerTool(error: unknown): McpTool | null {
  if (!(error instanceof ApiError) || error.code !== 'conflict') return null
  return McpToolSchema.safeParse(error.details).data ?? null
}
