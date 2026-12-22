import {
  EngineChangedSchema,
  EngineChangePreviewSchema,
  type EngineChanged,
  type EngineChangePreview,
  type PutEngineRequest,
} from '@score/contract'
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
  if (!(error instanceof ApiError) || error.code !== 'engine_change_blocked') return null
  return EngineChangePreviewSchema.shape.blockers.safeParse(error.details).data ?? null
}
