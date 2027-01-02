import { ReplyPageSchema } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useContext, useRef } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { FileLink } from './FileLink.tsx'
import type { PictureAt } from './markdown-pictures.ts'
import { MessagePlaceContext, useRoomFiles } from './message-files.ts'
import { PageFrame, usePageMay } from './PageFrame.tsx'
import { pages } from './page-runs.ts'
import { TypedPlaceContext } from './typed-code.ts'
import { useNear } from './use-near.ts'
import './drawn-block.css'

/**
 * A page that a reply names and that is a file of the agent (decision 284), in the space of a page that is typed. It stands in a
 * paragraph, where HTML allows no blocks: so everything is a span.
 */
export function NamedPage({
  at,
  words,
  streaming,
}: {
  at: PictureAt
  words: string
  streaming: boolean
}) {
  const files = useRoomFiles()
  const jobId = useContext(TypedPlaceContext)?.jobId ?? null
  const folder = useContext(MessagePlaceContext)?.folder
  const space = useRef<HTMLSpanElement>(null)
  const near = useNear(space)
  const address = `${at.src}&view=page&scripts=1`
  const pageMay = usePageMay(address)
  const { data, error } = useQuery({
    queryKey: ['chat', 'named-page', at.src],
    queryFn: async ({ signal }) =>
      ReplyPageSchema.parse(await apiFetch(at.src.replace(/^\/api\//, ''), { signal })),
    // While the reply is written the file may not be there yet.
    enabled: near && !streaming,
    ...{ staleTime: 0, retry: false, refetchOnWindowFocus: false },
  })
  const title = data?.title ?? words
  let view
  if (streaming) view = <span className="chat-drawn-quiet">Drawing when the reply is done</span>
  else if (error)
    view = (
      <span className="chat-drawn-quiet" role="status">
        {error instanceof ApiError ? error.message : 'This page can’t be shown.'}
      </span>
    )
  else if (!pageMay)
    view = (
      <span className="chat-drawn-quiet" role="status">
        This page was stopped.{' '}
        <button type="button" className="btn sm" onClick={() => pages.again(address)}>
          Start it again
        </button>
      </span>
    )
  else if (data) view = <PageFrame src={address} title={title} />
  return (
    <span className="chat-code chat-drawn chat-drawn-page" role="group" aria-label={title}>
      <span className="chat-code-head">
        <span className="chat-code-label" title={title}>
          {title}
        </span>
        {files && (
          <FileLink
            row={`chip:page:${at.agentId}/${at.path}`}
            className="chat-code-larger"
            addressFrom={(search) =>
              files.linkFor(jobId, { agentId: at.agentId, path: at.path, folder }, search)
            }
          >
            Open larger
          </FileLink>
        )}
      </span>
      <span ref={space} className="chat-drawn-space">
        <span className="chat-drawn-view" data-shows="page">
          {view}
        </span>
      </span>
    </span>
  )
}
