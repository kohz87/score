import { useRef, type CSSProperties } from 'react'
import { callFrame } from './page-pulse.ts'
import { useRun } from './use-run.ts'

export type Size = { width: number; height: number }

const isSize = (what: unknown): what is Size =>
  typeof what === 'object' &&
  what !== null &&
  ['width', 'height'].every((side) => Number((what as Record<string, unknown>)[side]) > 0)

/**
 * An SVG of an agent, as a picture (decision 284). It is painted in a closed page of its own (http/drawing-frame.ts) and never in
 * Score's: a few lines can ask for more than a computer can paint, and would stop all of Score. It can't be pressed in, so the wheel
 * and the finger move the chat.
 */
export function DrawingFrame({
  run,
  svg,
  title,
  style,
  onBroken,
  onSize,
}: {
  /** Its name among all that run: one that hung isn't started again under it. */
  run: string
  svg: string
  title: string
  style?: CSSProperties | undefined
  onBroken?: () => void
  /** Its own size, once it is drawn. */
  onSize?: (size: Size) => void
}) {
  const box = useRef<HTMLSpanElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const { loads, isStill, watch } = useRun(run, box)
  return (
    <span ref={box} className="chat-drawing-box" role="img" aria-label={title} style={style}>
      {isStill && <span role="status">This drawing was stopped.</span>}
      {loads && (
        <iframe
          ref={frame}
          title={title}
          src="/api/drawing-frame"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          tabIndex={-1}
          aria-hidden
          onLoad={() =>
            watch(callFrame(frame.current!.contentWindow, svg.toWellFormed()), (what) => {
              if (what === 'broken') onBroken?.()
              else if (isSize(what)) onSize?.(what)
            })
          }
        />
      )}
    </span>
  )
}
