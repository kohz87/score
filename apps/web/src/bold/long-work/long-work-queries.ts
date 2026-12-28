import {
  LongWorkSettingsSchema,
  type LongCommandAdd,
  type LongWorkSettings,
  type LongWorkSwitch,
  type LongWorkTurn,
} from '@score/contract'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'

// Long work on an agent's page (decision 245). What needs the password is a plain function, not a mutation: React Query keeps
// what a mutation was called with. Every answer is the whole setting, and it replaces the one that was shown.

const path = (agentId: string, rest = '') =>
  `coding-agents/${encodeURIComponent(agentId)}/long-work${rest}`

export const longWorkQuery = (agentId: string) => ({
  queryKey: ['coding', 'long-work', agentId],
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    LongWorkSettingsSchema.parse(await apiFetch(path(agentId), { signal })),
})

async function send(method: string, to: string, body?: unknown): Promise<LongWorkSettings> {
  return LongWorkSettingsSchema.parse(
    await apiFetch(to, {
      method,
      headers: { 'Idempotency-Key': newId() },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  )
}
export const turnLong = (agentId: string, body: LongWorkTurn) => send('PUT', path(agentId), body)
export const turnBackground = (agentId: string, body: LongWorkSwitch) =>
  send('PUT', path(agentId, '/background'), body)
export const addLongCommand = (agentId: string, body: LongCommandAdd) =>
  send('POST', path(agentId, '/commands'), body)

/** What takes no password: off, removing, and trying the folder's rules. */
export function useLongWorkActs(agentId: string) {
  const client = useQueryClient()
  const keep = (now: LongWorkSettings) => client.setQueryData(longWorkQuery(agentId).queryKey, now)
  const off = useMutation({
    mutationFn: (what: 'long' | 'background') =>
      (what === 'long' ? turnLong : turnBackground)(agentId, { on: false }),
    onSuccess: keep,
  })
  const remove = useMutation({
    mutationFn: (id: string) =>
      send('DELETE', path(agentId, `/commands/${encodeURIComponent(id)}`)),
    onSuccess: keep,
  })
  const tryRules = useMutation({
    mutationFn: () => send('POST', path(agentId, '/try-rules'), {}),
    onSuccess: keep,
  })
  /** Something is another than it was shown. */
  const again = () => client.invalidateQueries({ queryKey: longWorkQuery(agentId).queryKey })
  return { keep, again, off, remove, tryRules }
}
export type LongWorkActs = ReturnType<typeof useLongWorkActs>
