import { createContext, useContext, useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import type { WorkspaceLinkContext } from './Markdown.tsx'
import { pictureAt, type PicturePlace } from './markdown-pictures.ts'
import { LargePicture } from './LargePicture.tsx'
import { InLinkContext } from './message-files.ts'
import { NamedPage } from './NamedPage.tsx'

/** What the pictures of one text need to know of it. By context, so that no new piece of a reply draws them anew. */
export const PictureContext = createContext<{
  workspace?: WorkspaceLinkContext | undefined
  place?: PicturePlace | undefined
  streaming: boolean
}>({ streaming: false })

/** Its words and, where Score knows it, why it isn't there. */
function NotShown({ words, why }: { words: string; why: string | null }) {
  return (
    <>
      <span className="chat-md-image">{words}</span>
      {why && <span className="chat-md-image-why"> ({why.replace(/\.$/, '')})</span>}
    </>
  )
}

/** The same address says in words what an `<img>` can't. */
const whyNot = (src: string): Promise<string> =>
  apiFetch(src.replace(/^\/api\//, '')).then(
    () => 'This picture can’t be shown.',
    (error: unknown) =>
      error instanceof ApiError ? error.message : 'This picture can’t be shown.',
  )

/** A picture in a text. Nothing is fetched but from Score, which looks only in the folder of the agent that wrote it. */
export function ChatPicture({
  src,
  alt,
  isInline = false,
}: {
  src?: unknown
  alt?: string | undefined
  /** Words follow it on its line (`remarkInlinePictures`). */
  isInline?: boolean
}) {
  const { workspace, place, streaming } = useContext(PictureContext)
  const words = alt || 'image'
  const at = pictureAt(typeof src === 'string' ? src : undefined, workspace, place)
  if ('why' in at) return <NotShown words={words} why={at.why} />
  return at.page ? (
    <NamedPage key={at.src} {...{ at, words, streaming }} />
  ) : (
    <Picture key={at.src} src={at.src} {...{ words, isInline }} />
  )
}

function Picture({ src, words, isInline }: { src: string; words: string; isInline: boolean }) {
  const { streaming } = useContext(PictureContext)
  const inLink = useContext(InLinkContext)
  const [large, setLarge] = useState(false)
  const [failed, setFailed] = useState<{ why: string | null; streaming: boolean } | null>(null)
  // One that wasn't there yet while the reply was written is asked for once more at its end.
  const isGone = failed?.streaming === streaming
  if (isGone && failed.why !== null) {
    const said = <NotShown words={words} why={failed.why} />
    // Its place stays as high as it was, so that nothing under it moves (decision 284).
    return isInline ? said : <span className="chat-md-frame">{said}</span>
  }
  const picture = !isGone && (
    <img
      className="chat-md-picture"
      src={src}
      alt={words}
      loading="lazy"
      onError={() => {
        setFailed({ why: null, streaming })
        void whyNot(src).then((why) => setFailed({ why, streaming }))
      }}
    />
  )
  return (
    <>
      <span className={isInline ? 'chat-md-frame chat-md-frame--inline' : 'chat-md-frame'}>
        {inLink ? (
          // A press follows the link.
          picture
        ) : (
          <button
            type="button"
            className="chat-md-open"
            aria-label={`Open the picture: ${words}`}
            onClick={() => setLarge(true)}
          >
            {picture}
          </button>
        )}
      </span>
      {large && <LargePicture src={src} alt={words} onClose={() => setLarge(false)} />}
    </>
  )
}
