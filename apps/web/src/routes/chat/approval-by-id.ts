import type { Approval } from '@score/contract'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { useStream } from '../../data/query-client.ts'
import { readApproval } from '../../data/unread-approvals.ts'
import { useAnswers, useApprovals, withAnswer } from './approval-answers.ts'

/** A request a message names, or why it can't be shown: `unread` = this tab is older than the server. */
export type KnownRequest = Approval | 'loading' | 'unread' | 'gone' | 'error'

const approvalKey = (id: string) => ['chat', 'approval', id] as const

/**
 * The requests with these ids. The list holds every waiting one and the newest others, so an older one is read by its id
 * and kept live from the stream.
 */
export function useRequests(ids: readonly string[]): ReadonlyMap<string, KnownRequest> {
  const client = useQueryClient()
  const stream = useStream()
  const { data, status } = useApprovals()
  const answers = useAnswers()
  const listed = useMemo(() => new Map(data?.map((item) => [item.id, item])), [data])
  const beyond = status === 'success' ? ids.filter((id) => !listed.has(id)) : []
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type !== 'approval.updated' && event.type !== 'approval.requested') return
        const key = approvalKey(event.data.id)
        if (client.getQueryState(key)) client.setQueryData(key, event.data)
      }),
    [stream, client],
  )
  const read = useQueries({
    queries: beyond.map((id) => ({
      queryKey: approvalKey(id),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        readApproval(await apiFetch(`approvals/${encodeURIComponent(id)}`, { signal })) ??
        ('unread' as const),
      retry: false,
      staleTime: Infinity,
    })),
  })
  return new Map(
    ids.map((id): [string, KnownRequest] => {
      const known = listed.get(id)
      if (known) return [id, known]
      const own = read[beyond.indexOf(id)]
      if (own?.data) return [id, own.data === 'unread' ? 'unread' : withAnswer(own.data, answers)]
      if (own?.error)
        return [id, own.error instanceof ApiError && own.error.status === 404 ? 'gone' : 'error']
      return [id, status === 'error' ? 'error' : 'loading']
    }),
  )
}
