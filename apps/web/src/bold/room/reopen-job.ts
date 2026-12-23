import { JobSchema } from '@score/contract'
import type { QueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { changeCachedJob } from './room-queries.ts'

/** Opens a closed job again, so the message the server refused can go into it. */
export async function reopenJob(queryClient: QueryClient, jobId: string): Promise<void> {
  const reopened = JobSchema.parse(
    await apiFetch(`jobs/${encodeURIComponent(jobId)}/reopen`, {
      method: 'POST',
      headers: { 'Idempotency-Key': newId() },
      body: '{}',
    }),
  )
  changeCachedJob(queryClient, reopened, 'upsert')
}
