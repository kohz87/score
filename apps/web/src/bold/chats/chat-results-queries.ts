import {
  ChatResultsSchema,
  typedBlockKind,
  typedBlocks,
  type ChatResultsJob,
  type MessagePart,
  type StreamEvent,
} from '@score/contract'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { apiFetch } from '../../data/api.ts'
import { useStream } from '../../data/query-client.ts'

export const chatResultsKey = (roomId: string) => ['bold', 'chat-results', roomId] as const

export type ChatResultsRead = {
  /** The jobs read so far that have files, newest first, each once. */
  jobs: ChatResultsJob[]
  pending: boolean
  failed: boolean
  error: unknown
  /** There are older jobs to ask for. */
  more: boolean
  loadingMore: boolean
  loadMore: () => void
  retry: () => void
}

/** A burst of events is one read, as for a job's results; the pages on screen are all read again. */
const REFRESH_MS = 2000

const typed = (parts: MessagePart[] | undefined) =>
  typedBlocks(parts ?? []).some(({ language }) => typedBlockKind(language) === 'page')

/** Whether an event can change what this chat's agents made. A streamed word can't. */
export function changesResults(
  event: StreamEvent,
  roomId: string,
  agentIds: ReadonlySet<string>,
): boolean {
  switch (event.type) {
    case 'job.upserted':
    case 'job.deleted':
    case 'message.deleted':
      return event.data.roomId === roomId
    // A page typed into the chat is there once its message is whole.
    case 'message.completed':
    case 'message.updated':
      return event.data.roomId === roomId && typed(event.data.parts)
    case 'watch.frame':
      return agentIds.has(event.data.agentId)
    default:
      return false
  }
}

/** Two pages of a list that moved between their reads may both hold a job: the newer read stands. */
export function jobsOnce(pages: readonly { jobs: ChatResultsJob[]; asOfSeq: number }[]) {
  const newest = new Map<string, number>()
  for (const { jobs, asOfSeq } of pages)
    for (const { jobId } of jobs) newest.set(jobId, Math.max(newest.get(jobId) ?? -1, asOfSeq))
  const seen = new Set<string>()
  return pages
    .flatMap(({ jobs, asOfSeq }) => jobs.filter((job) => newest.get(job.jobId) === asOfSeq))
    .filter(({ jobId }) => !seen.has(jobId) && seen.add(jobId))
    .sort((a, b) => b.at.localeCompare(a.at) || b.jobId.localeCompare(a.jobId))
}

/** What was made in a chat, some jobs at a time (RT.U1-18), kept fresh by the stream while it is in sight. */
export function useChatResults(
  roomId: string | null,
  visible: boolean,
  members: readonly string[],
): ChatResultsRead {
  const stream = useStream()
  const queryClient = useQueryClient()
  const query = useInfiniteQuery({
    queryKey: chatResultsKey(roomId ?? ''),
    enabled: visible && roomId !== null,
    retry: false,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) =>
      ChatResultsSchema.parse(
        await apiFetch(
          `rooms/${encodeURIComponent(roomId!)}/results${pageParam === null ? '' : `?before=${encodeURIComponent(pageParam)}`}`,
          { signal },
        ),
      ),
    getNextPageParam: (page) => page.nextCursor,
  })
  const jobs = useMemo(() => jobsOnce(query.data?.pages ?? []), [query.data])

  const agents = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    agents.current = new Set(members)
  })
  useEffect(() => {
    if (!visible || roomId === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        void queryClient.invalidateQueries({ queryKey: chatResultsKey(roomId), exact: true })
      }, REFRESH_MS)
    }
    const offEvents = stream.subscribe((event) => {
      if (changesResults(event, roomId, agents.current)) refresh()
    })
    const offControl = stream.onControl(({ resync }) => {
      if (resync) refresh()
    })
    return () => {
      offEvents()
      offControl()
      clearTimeout(timer)
    }
  }, [queryClient, roomId, stream, visible])

  // An answer may hold no job with a file, or only the one in view, and still not be the end: then the next is read.
  const { hasNextPage, isFetching, isError, fetchNextPage } = query
  const thin = jobs.length < 2
  useEffect(() => {
    if (visible && thin && hasNextPage && !isFetching && !isError) void fetchNextPage()
  }, [fetchNextPage, hasNextPage, isError, isFetching, thin, visible])

  return {
    jobs,
    pending: roomId !== null && (query.isPending || (thin && hasNextPage && !isError)),
    failed: isError,
    error: query.error,
    more: hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void fetchNextPage(),
    retry: () => void query.refetch(),
  }
}
