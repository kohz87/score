import {
  AgentMemorySchema,
  MemoryAddResponseSchema,
  MemoryForgetResponseSchema,
  MemoryKeptSchema,
  MemoryWaitingSchema,
  type AgentMemory,
  type MemoryReads,
} from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../../data/api.ts'
import { newId } from '../../../data/ids.ts'
import { historyKey, knowledgeKey, noteKey } from '../knowledge-queries.ts'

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

/** What is kept of a note, for the question before it is forgotten or moved. Not kept in this browser. */
export function useKept(path: string | null) {
  return useQuery({
    queryKey: [...knowledgeKey, 'kept', path ?? ''],
    enabled: path !== null,
    queryFn: async ({ signal }) =>
      MemoryKeptSchema.parse(
        await apiFetch(`knowledge/memory/kept?path=${encodeURIComponent(path!)}`, { signal }),
      ),
    gcTime: 0,
    retry: false,
  })
}

/** The agents with suggestions that wait for the person. */
export function useMemoryWaiting() {
  return useQuery({
    queryKey: [...knowledgeKey, 'waiting'],
    queryFn: async ({ signal }) =>
      MemoryWaitingSchema.parse(await apiFetch('memory-suggestions', { signal })).items,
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
      /** `line`: the id of one line; without it the whole note. */
      mutationFn: async (ask: { path: string; line?: string }) =>
        MemoryForgetResponseSchema.parse(
          await apiFetch('knowledge/memory/forget', {
            method: 'POST',
            body: JSON.stringify(ask),
          }),
        ),
      onSuccess: ({ path }, { line }) => {
        // Its text doesn't stay in this browser either. A note that loses a line stays open: its editor loads it again.
        queryClient.removeQueries({ queryKey: historyKey(path) })
        if (line === undefined) queryClient.removeQueries({ queryKey: noteKey(path) })
        return refresh()
      },
    }),
  }
}
