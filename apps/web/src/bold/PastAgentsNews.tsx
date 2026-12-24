import { PastAgentsSchema } from '@score/contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../data/api.ts'

const key = ['past-agents'] as const

/** RT.CC-10: the one line on agents Score took away by itself. It stands until somebody has read it. */
export function PastAgentsNews() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      PastAgentsSchema.parse(await apiFetch('past-agents', { signal })).news,
    retry: false,
  })
  const read = useMutation({
    mutationFn: () => apiFetch('past-agents', { method: 'DELETE' }),
    onSuccess: () => queryClient.setQueryData(key, null),
  })
  if (!data) return null
  return (
    <p className="bold-team-paused">
      <span role="status">{read.isError ? `${data} Couldn’t dismiss this. Try again.` : data}</span>
      <button
        type="button"
        className="btn sm"
        disabled={read.isPending}
        onClick={() => read.mutate()}
      >
        Dismiss
      </button>
    </p>
  )
}
