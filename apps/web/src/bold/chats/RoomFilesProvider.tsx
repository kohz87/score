import type { JobResults } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router'
import { useOptionalStream } from '../../data/query-client.ts'
import {
  FilesPlaceContext,
  RoomFilesContext,
  type RoomFiles,
} from '../../routes/chat/message-files.ts'
import { fetchJobResults, jobResultsKey } from '../bold-results-queries.ts'
import { agentFileLink, chatFileLink, typedLink, viewerLink } from './files-model.ts'
import { NamedFiles } from './named-files.ts'
import { rememberOpenedRow } from './opened-row.ts'

/** Agents write while the chat is open: their names are looked at again, at most so often. */
const REFRESH_MS = 2000

/**
 * Opens the files that messages name in the panel, beside the chat (RT.U1-13). What a job changed comes from the results
 * the panel has read already: no extra request to draw a message.
 */
export function RoomFilesProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const { key } = useLocation()
  const place = useRef<string | null>(null)
  const away = useContext(FilesPlaceContext)
  useLayoutEffect(() => {
    place.current = key
    return () => {
      place.current = null
    }
  }, [key])
  const [names] = useState(() => new NamedFiles())
  const stream = useOptionalStream()
  useEffect(() => {
    if (!stream) return
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const off = stream.subscribe((event) => {
      if (event.type !== 'watch.frame' || timers.has(event.data.agentId)) return
      const { agentId } = event.data
      const refresh = () => {
        timers.delete(agentId)
        names.refresh(agentId)
      }
      timers.set(agentId, setTimeout(refresh, REFRESH_MS))
    })
    return () => {
      off()
      timers.forEach((timer) => clearTimeout(timer))
    }
  }, [names, stream])
  const files = useMemo<RoomFiles>(
    () => ({
      names: {
        subscribe: names.subscribe,
        pathOf: (agentId, name, folder) => names.pathOf(agentId, name, folder),
        folderOf: (agentId, name, folder) => names.folderOf(agentId, name, folder),
        show: (agentId, name, folder) => names.show(agentId, name, folder),
      },
      linkFor(jobId, target, search, loose, there) {
        const results = jobId ? queryClient.getQueryData<JobResults>(jobResultsKey(jobId)) : null
        const job = jobId && results ? { id: jobId, results } : null
        return chatFileLink(away ?? search, target, job, loose, there)
      },
      typedLink: (messageId, block, search) => typedLink(away ?? search, messageId, block),
      partLink(message, part, previous, folder) {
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
          return open(`chip:${draft}`, (search) =>
            viewerLink(away ?? search, jobId, 'draft', draft),
          )
        }
        if (part.kind === 'document') return null
        return open(`chip:${part.agentId}/${part.path}`, (search) =>
          agentFileLink(away ?? search, { ...part, folder: own ? folder : undefined }),
        )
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
    [away, names, queryClient],
  )
  return <RoomFilesContext value={files}>{children}</RoomFilesContext>
}
