import {
  EngineChangedSchema,
  EngineChangePreviewSchema,
  type EngineChanged,
  type EngineChangePreview,
  type PutEngineRequest,
} from '@score/contract'
import { queryOptions, skipToken } from '@tanstack/react-query'
import { ApiError, apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'

// Changing an agent between Codex and Score (contract section 24, RT.R3-13).

export type ChangeableEngine = EngineChangePreview['to']
const pathOf = (agentId: string) => `agents/${encodeURIComponent(agentId)}/engine`

/** Read afresh each time the dialog opens: what blocks a change is what blocks it now. */
export const enginePreviewQuery = (agentId: string, to: ChangeableEngine) => ({
  queryKey: ['engine-change', agentId, to],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    EngineChangePreviewSchema.parse(await apiFetch(`${pathOf(agentId)}?to=${to}`, { signal })),
  staleTime: 0,
  gcTime: 0,
  retry: false,
})

/** What the last change did, until the person closes it. Only `setQueryData` fills it. */
export const engineChangedQuery = (agentId: string) =>
  queryOptions<EngineChanged | null>({
    queryKey: ['engine-changed', agentId],
    queryFn: skipToken,
  })

/** A plain function: the password must not be in any cache. */
export const putEngine = async (agentId: string, body: PutEngineRequest): Promise<EngineChanged> =>
  EngineChangedSchema.parse(
    await apiFetch(pathOf(agentId), {
      method: 'PUT',
      headers: { 'Idempotency-Key': newId() },
      body: JSON.stringify(body),
    }),
  )

/** What blocks it now, from a refusal of a change that was free when the dialog opened. */
export function newBlockers(error: unknown): EngineChangePreview['blockers'] | null {
  if (!(error instanceof ApiError)) return null
  // Only runs in the way: the server says the agent is busy, and names them too.
  if (error.code !== 'engine_change_blocked' && error.code !== 'agent_busy') return null
  return (
    EngineChangePreviewSchema.pick({ blockers: true }).safeParse(error.details).data?.blockers ??
    null
  )
}

/** The text Codex would get isn't the one the dialog showed. */
export const textChanged = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'instructions_changed'
