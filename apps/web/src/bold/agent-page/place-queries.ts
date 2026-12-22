import {
  AgentProfileSchema,
  SandboxStatusSchema,
  type AgentProfile,
  type PatchAgentProfileRequest,
} from '@score/contract'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'

// Where a Score agent's commands run (contract section 24). Plain functions, not mutations: React Query keeps what a
// mutation was called with, and the password must not be in any cache.

export const sandboxStatusQuery = {
  queryKey: ['settings', 'sandbox'],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    SandboxStatusSchema.parse(await apiFetch('settings/sandbox', { signal })),
  retry: false,
}

const pathOf = (agentId: string) => `agents/${encodeURIComponent(agentId)}/profile`
const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Idempotency-Key': newId() },
  body: JSON.stringify(body),
})

export type PlaceChange = Pick<
  PatchAgentProfileRequest,
  'sandbox' | 'network' | 'workspace' | 'password'
>
export const patchPlace = async (agentId: string, body: PlaceChange): Promise<AgentProfile> =>
  AgentProfileSchema.parse(await apiFetch(pathOf(agentId), send('PATCH', body)))
/** "Make a folder": a new one of the agent's own, which only its owner can open. */
export const makeFolder = async (agentId: string, password?: string): Promise<AgentProfile> =>
  AgentProfileSchema.parse(
    await apiFetch(`${pathOf(agentId)}/workspace`, send('POST', password ? { password } : {})),
  )
