import { GoalCommandsSchema, type GoalCommands, type LongCommandAdd } from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'

// What Score itself may run for "Done when" of a goal (decision 245): the lists of the folders an agent works in.

const path = (agentId: string, rest = '') =>
  `coding-agents/${encodeURIComponent(agentId)}/goal-commands${rest}`
const key = (agentId: string) => ['coding', 'goal-commands', agentId]

/** Not a mutation: React Query keeps what a mutation was called with, and this has the password in it. */
export const addGoalCommand = async (agentId: string, body: LongCommandAdd) =>
  GoalCommandsSchema.parse(
    await apiFetch(path(agentId), {
      method: 'POST',
      headers: { 'Idempotency-Key': newId() },
      body: JSON.stringify(body),
    }),
  )

export function useGoalCommands(agentId: string, on = true) {
  const client = useQueryClient()
  const keep = (now: GoalCommands) => client.setQueryData(key(agentId), now)
  const read = useQuery({
    queryKey: key(agentId),
    queryFn: async ({ signal }) =>
      GoalCommandsSchema.parse(await apiFetch(path(agentId), { signal })),
    enabled: on,
  })
  const remove = useMutation({
    mutationFn: async (id: string) =>
      GoalCommandsSchema.parse(
        await apiFetch(path(agentId, `/${encodeURIComponent(id)}`), { method: 'DELETE' }),
      ),
    onSuccess: keep,
  })
  return { read, remove, keep }
}
