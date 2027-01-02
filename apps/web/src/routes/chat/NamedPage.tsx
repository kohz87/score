import { ReplyPageSchema } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { DrawnLabel, drawnName } from './DrawnLabel.tsx'
import { LargeDrawing } from './LargeDrawing.tsx'
import type { PictureAt } from './markdown-pictures.ts'
import { PageFrame } from './PageFrame.tsx'
import { pages } from './page-runs.ts'
import { useMayRun } from './use-run.ts'
import { useNear } from './use-near.ts'
import './drawn-block.css'

/**
 * A page that a reply names and that is a file of the agent (decision 284), in the space of a page that is typed. It stands in a
 * paragraph, where HTML allows no blocks: so everything is a span.
 */
export function NamedPage({
  at,
  words,
  agent,
  streaming,
}: {
  at: PictureAt
  words: string
  agent: string | null | undefined
  streaming: boolean
}) {
  const space = useRef<HTMLSpanElement>(null)
  const near = useNear(space)
  const address = `${at.src}&view=page&scripts=1`
  const pageMay = useMayRun(address)
  const { data, error } = useQuery({
    queryKey: ['chat', 'named-page', at.src],
    queryFn: async ({ signal }) =>
      ReplyPageSchema.parse(await apiFetch(at.src.replace(/^\/api\//, ''), { signal })),
    // While the reply is written the file may not be there yet.
    enabled: near && !streaming,
    ...{ staleTime: 0, retry: false, refetchOnWindowFocus: false },
  })
  const title = data?.title ?? words
  const named = drawnName('page', agent, title)
  const [anyway, setAnyway] = useState(false)
  const [large, setLarge] = useState(false)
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
  else if (data?.needsFiles && !anyway)
    view = (
      <span className="chat-drawn-quiet" role="status">
        This page needs files from outside.{' '}
        <button type="button" className="btn sm" onClick={() => setAnyway(true)}>
          Show it without them
        </button>
      </span>
    )
  else if (data) view = <PageFrame src={address} title={named} />
  return (
    <span className="chat-code chat-drawn chat-drawn-page" role="group" aria-label={named}>
      <span className="chat-code-head">
        <DrawnLabel kind="page" {...{ agent, title }} />
        <button
          type="button"
          className="chat-code-larger"
          disabled={!data || !pageMay}
          onClick={() => setLarge(true)}
        >
          Open larger
        </button>
      </span>
      <span ref={space} className="chat-drawn-space">
        <span className="chat-drawn-view" data-shows="page">
          {large ? null : view}
        </span>
      </span>
      {large && (
        <LargeDrawing kind="page" {...{ agent, title }} onClose={() => setLarge(false)}>
          <PageFrame src={address} title={named} />
        </LargeDrawing>
      )}
    </span>
  )
}
