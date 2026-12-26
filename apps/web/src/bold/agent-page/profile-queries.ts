import {
  AgentProfileSchema,
  ProfileTextSchema,
  NewScoreAgentSchema,
  type AgentProfile,
  type PatchAgentProfileRequest,
  type ProfileSection,
  type ProfileText,
  type ScoreAgentCreate,
} from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { agentEffortsKey } from '../efforts/effort-queries.ts'

// The profile of an agent on Score's own engine (contract section 23): its two texts, its model, effort and fallbacks.

const pathOf = (agentId: string) => `agents/${encodeURIComponent(agentId)}/profile`
export const profileQuery = (agentId: string) => ({
  queryKey: ['team', 'profile', agentId],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    AgentProfileSchema.parse(await apiFetch(pathOf(agentId), { signal })),
})
export const useProfile = (agentId: string) => useQuery(profileQuery(agentId))

/** The lists that name the agent's model or a text of it, and which endpoints are in use. */
function useRefresh(agentId: string) {
  const client = useQueryClient()
  return () => {
    for (const queryKey of [
      ['team', 'detail', agentId],
      ['team', 'agents'],
      ['chat', 'agents'],
      ['model-providers'],
      agentEffortsKey(agentId),
    ])
      void client.invalidateQueries({ queryKey })
  }
}

export function useProfilePatch(agentId: string) {
  const client = useQueryClient()
  const refresh = useRefresh(agentId)
  return useMutation({
    mutationFn: async (body: PatchAgentProfileRequest) =>
      AgentProfileSchema.parse(
        await apiFetch(pathOf(agentId), {
          method: 'PATCH',
          headers: { 'Idempotency-Key': newId() },
          body: JSON.stringify(body),
        }),
      ),
    onSuccess: (profile) => {
      client.setQueryData(profileQuery(agentId).queryKey, profile)
      refresh()
    },
  })
}

export function useSaveText(agentId: string) {
  const client = useQueryClient()
  const refresh = useRefresh(agentId)
  return async (section: ProfileSection, text: string, base: number): Promise<ProfileText> => {
    const saved = ProfileTextSchema.parse(
      await apiFetch(`${pathOf(agentId)}/${section}`, {
        method: 'PUT',
        headers: { 'Idempotency-Key': newId() },
        body: JSON.stringify({ text, baseRevision: base }),
      }),
    )
    client.setQueryData<AgentProfile>(
      profileQuery(agentId).queryKey,
      (now) => now && { ...now, [section]: saved },
    )
    refresh()
    return saved
  }
}

export const createScoreAgent = async (body: ScoreAgentCreate, key: string) =>
  NewScoreAgentSchema.parse(
    await apiFetch('score-agents', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body),
    }),
  )

/** Said under the name of a new agent: of one that is there, or was. */
export const NAME_TAKEN = 'This name is taken. Choose another.'

export type ProfileField = 'id' | 'model' | 'text' | 'folder' | 'form'
/** One sentence per error word of the profile routes; a word that isn't here keeps the server's own. */
export function profileProblem(
  error: unknown,
  act: 'create' | 'model' | 'text',
): { field: ProfileField; text: string } {
  if (!(error instanceof ApiError))
    return { field: 'form', text: 'Score didn’t answer. Try again.' }
  switch (error.code) {
    case 'not_paired':
      return {
        field: 'form',
        text: 'Pair this browser using the link in the server terminal first.',
      }
    case 'conflict':
      return act === 'create'
        ? { field: 'id', text: NAME_TAKEN }
        : { field: 'text', text: 'This text was changed somewhere else.' }
    case 'provider_missing':
      return { field: 'model', text: 'This endpoint is gone. Choose another one.' }
    case 'workspace_unavailable':
      return { field: 'folder', text: error.message }
    case 'too_large':
      return { field: 'text', text: 'This text is longer than 256 KB. Shorten it to save it.' }
    case 'agent_busy':
      return { field: 'form', text: 'This agent is working. Try again when it is done.' }
    case 'not_found':
      return { field: 'form', text: 'This agent is gone. It was removed somewhere else.' }
    case 'unsupported':
      return { field: 'form', text: 'This can’t be changed for this agent yet.' }
    // Its sentence names the rule: the same model twice, an effort nobody knows, a character that can't be stored.
    case 'bad_request':
      return {
        field: act === 'text' ? 'text' : act === 'model' ? 'model' : 'form',
        text: error.message,
      }
  }
  return { field: 'form', text: error.message }
}
