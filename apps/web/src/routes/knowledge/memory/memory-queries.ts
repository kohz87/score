import {
  AgentMemorySchema,
  MemoryAddResponseSchema,
  MemoryForgetResponseSchema,
  type AgentMemory,
  type MemoryReads,
} from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../../data/api.ts'
import { newId } from '../../../data/ids.ts'
import { knowledgeKey, noteKey } from '../knowledge-queries.ts'

// What an agent remembers, as the page shows it (contract §12, Memory).

/** Nothing on the stream says that an agent suggested something. */
const LOOK_AGAIN_MS = 20_000

export const memoryKey = (agentId: string) => [...knowledgeKey, 'memory', agentId] as const
const folderApi = (agentId: string) => `agents/${encodeURIComponent(agentId)}/memory-folder`

export function useAgentMemory(agentId: string | null) {
  return useQuery({
    queryKey: memoryKey(agentId ?? ''),
    enabled: agentId !== null,
    queryFn: async ({ signal }) =>
      AgentMemorySchema.parse(await apiFetch(folderApi(agentId!), { signal })),
    refetchInterval: LOOK_AGAIN_MS,
    retry: false,
  })
}

export function useMemoryFolderActions() {
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: knowledgeKey })
  return {
    /** `key`: the same for a second try with the same text, so nothing is written twice. */
    add: useMutation({
      mutationFn: async (ask: { agentId: string; text: string; path?: string; key: string }) =>
        MemoryAddResponseSchema.parse(
          await apiFetch(`${folderApi(ask.agentId)}/facts`, {
            method: 'POST',
            headers: { 'Idempotency-Key': ask.key },
            body: JSON.stringify({ text: ask.text, ...(ask.path ? { path: ask.path } : {}) }),
          }),
        ),
      onSuccess: refresh,
    }),
    answer: useMutation({
      mutationFn: async (ask: { agentId: string; id: string; accept: boolean }) =>
        AgentMemorySchema.parse(
          await apiFetch(`${folderApi(ask.agentId)}/suggestions/${encodeURIComponent(ask.id)}`, {
            method: 'POST',
            headers: { 'Idempotency-Key': newId() },
            body: JSON.stringify({ accept: ask.accept }),
          }),
        ),
      onSuccess: (memory) => {
        queryClient.setQueryData<AgentMemory>(memoryKey(memory.agentId), memory)
        return refresh()
      },
    }),
    setReads: useMutation({
      mutationFn: (ask: { path: string; reads: MemoryReads }) =>
        apiFetch('knowledge/memory/reads', { method: 'PUT', body: JSON.stringify(ask) }),
      onSuccess: refresh,
    }),
    forget: useMutation({
      mutationFn: async (path: string) =>
        MemoryForgetResponseSchema.parse(
          await apiFetch('knowledge/memory/forget', {
            method: 'POST',
            body: JSON.stringify({ path }),
          }),
        ),
      onSuccess: ({ path }) => {
        // Its text doesn't stay in this browser either.
        queryClient.removeQueries({ queryKey: noteKey(path) })
        return refresh()
      },
    }),
  }
}
