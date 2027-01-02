import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useContext, useRef, useState, type CSSProperties } from 'react'
import { DrawingFrame, type Size } from './DrawingFrame.tsx'
import { drawnName } from './DrawnLabel.tsx'
import { LargeDrawing } from './LargeDrawing.tsx'
import { InLinkContext } from './message-files.ts'
import { NotShown, whyNot } from './not-shown.tsx'
import { useNear } from './use-near.ts'
import './drawn-block.css'

/** As wide and high as a picture of this size is in its place; until it is known there is only the place. */
const shaped = ({ width, height }: Size): CSSProperties => ({
  width: `min(100%, ${width}px, calc(var(--picture-height) * ${width / height}))`,
  aspectRatio: `${width} / ${height}`,
})

/** A saved SVG that a reply names (decision 284): it looks like any picture there, and is painted in a closed frame. */
export function NamedDrawing({
  src,
  words,
  agent,
  isInline,
  streaming,
}: {
  src: string
  words: string
  agent: string | null | undefined
  isInline: boolean
  streaming: boolean
}) {
  const inLink = useContext(InLinkContext)
  const box = useRef<HTMLSpanElement>(null)
  const near = useNear(box)
  const [size, setSize] = useState<Size | null>(null)
  const [isBroken, setBroken] = useState(false)
  const [large, setLarge] = useState(false)
  const { data: svg, error } = useQuery({
    // One that wasn't there yet while the reply was written is asked for once more at its end.
    queryKey: ['chat', 'named-drawing', src, streaming],
    queryFn: async ({ signal }): Promise<string> => {
      const answer = await fetch(src, { signal })
      if (!answer.ok) throw new Error(await whyNot(src))
      return answer.text()
    },
    enabled: near,
    placeholderData: keepPreviousData,
    ...{ staleTime: 0, retry: false, refetchOnWindowFocus: false },
  })
  const why = error?.message ?? (isBroken ? 'This picture can’t be shown.' : null)
  if (why !== null) {
    const said = <NotShown words={words} why={why} />
    return isInline ? said : <span className="chat-md-frame">{said}</span>
  }
  const named = drawnName('drawing', agent, words)
  const drawing = svg !== undefined && (
    <DrawingFrame
      {...{ run: src, svg, title: named, onSize: setSize }}
      onBroken={() => setBroken(true)}
    />
  )
  const look = { className: 'chat-md-drawing', style: size ? shaped(size) : undefined }
  return (
    <>
      <span
        ref={box}
        className={isInline ? 'chat-md-frame chat-md-frame--inline' : 'chat-md-frame'}
        data-drawn={size !== null || undefined}
      >
        {inLink ? (
          // A press follows the link.
          <span {...look}>{drawing}</span>
        ) : (
          <button
            type="button"
            {...look}
            aria-label={`Open the picture: ${named}`}
            onClick={() => setLarge(true)}
          >
            {!large && drawing}
          </button>
        )}
      </span>
      {large && svg !== undefined && (
        <LargeDrawing
          {...{ kind: 'drawing', agent, title: words, drawing: { run: src, svg } }}
          onClose={() => setLarge(false)}
        />
      )}
    </>
  )
}
