import type { JobResults } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { RoomFilesContext, type RoomFiles } from '../../routes/chat/message-files.ts'
import { fetchJobResults, jobResultsKey } from '../bold-results-queries.ts'
import { agentFileLink, chatFileLink, typedLink, viewerLink } from './files-model.ts'
import { rememberOpenedRow } from './opened-row.ts'

/**
 * Opens the files that messages name in the panel, beside the chat (RT.U1-13). What a job changed comes from the results
 * the panel has read already: no extra request to draw a message.
 */
export function RoomFilesProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const { key } = useLocation()
  const place = useRef<string | null>(null)
  useLayoutEffect(() => {
    place.current = key
    return () => {
      place.current = null
    }
  }, [key])
  const files = useMemo<RoomFiles>(
    () => ({
      linkFor(jobId, target, search, loose) {
        const results = jobId ? queryClient.getQueryData<JobResults>(jobResultsKey(jobId)) : null
        return chatFileLink(search, target, jobId && results ? { id: jobId, results } : null, loose)
      },
      typedLink: (messageId, block, search) => typedLink(search, messageId, block),
      partLink(message, part, previous) {
        const { author, jobId } = message
        if (author.kind !== 'agent') return null
        const open = (row: string, to: (search: string) => string) => ({
          to,
          row,
          opened: () => rememberOpenedRow(row),
        })
        // A file an agent hands over is a draft of the job (server: exchanges/results.ts names it so), unless it is in
        // somebody else's folder, or the message is of an earlier version.
        const own = part.kind === 'document' || part.agentId === author.agentId
        if (jobId && own && !previous) {
          const draft = `draft:${message.id}:${part.kind === 'document' ? part.mediaId : part.path}`
          return open(`chip:${draft}`, (search) => viewerLink(search, jobId, 'draft', draft))
        }
        if (part.kind === 'document') return null
        return open(`chip:${part.agentId}/${part.path}`, (search) => agentFileLink(search, part))
      },
      async prepare(jobId) {
        if (!jobId) return
        const queryKey = jobResultsKey(jobId)
        const query = queryClient.getQueryCache().find({ queryKey, exact: true })
        // With the panel closed nothing has read them, or not since they changed, and its waiting query doesn't count as
        // stale: without the results a changed file would open without its changes.
        const read = query?.state
        const fresh = read?.data && !read.isInvalidated && read.fetchStatus !== 'fetching'
        if (fresh && !query?.isStale()) return
        await queryClient.fetchQuery({
          queryKey,
          queryFn: ({ signal }) => fetchJobResults(jobId, signal),
          staleTime: 0,
          retry: false,
        })
      },
      placeNow: () => place.current,
    }),
    [queryClient],
  )
  return <RoomFilesContext value={files}>{children}</RoomFilesContext>
}
