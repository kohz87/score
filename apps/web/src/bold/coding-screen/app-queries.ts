import { WorkAppsSchema, type WorkAppPut, type WorkApps } from '@score/contract'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'

// How the app of a project starts (decision 250; contract section 8). Plain functions and no mutations: React Query keeps what
// a mutation was called with, and this holds a password and the app's values.

const path = (agentId: string) => `coding-agents/${encodeURIComponent(agentId)}/work-app`

export const workAppsQuery = (agentId: string) => ({
  queryKey: ['coding', 'work-app', agentId],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    WorkAppsSchema.parse(await apiFetch(path(agentId), { signal })),
})
export const putApp = async (agentId: string, body: WorkAppPut): Promise<WorkApps> =>
  WorkAppsSchema.parse(
    await apiFetch(path(agentId), {
      method: 'PUT',
      headers: { 'Idempotency-Key': newId() },
      body: JSON.stringify(body),
    }),
  )
export const dropApp = async (agentId: string, folder: string): Promise<WorkApps> =>
  WorkAppsSchema.parse(
    await apiFetch(`${path(agentId)}?folder=${encodeURIComponent(folder)}`, { method: 'DELETE' }),
  )
