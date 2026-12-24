import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { SIDE_LEAST, sideWide, STEP } from './side-width.ts'

/** Between the text and the side: makes the side wider, by dragging or with the arrows. */
export function SideHandle({
  width,
  most,
  onWidth,
}: {
  width: number
  most: number
  onWidth: (width: number) => void
}) {
  const from = useRef<{ x: number; width: number } | null>(null)
  const set = (wanted: number) => onWidth(sideWide(wanted, most))
  function onKeyDown(event: KeyboardEvent) {
    const to = {
      ...{ ArrowLeft: width + STEP, ArrowRight: width - STEP },
      ...{ Home: SIDE_LEAST, End: most },
    }[event.key]
    if (to === undefined || !Number.isFinite(to)) return
    event.preventDefault()
    set(to)
  }
  function onMove(event: PointerEvent) {
    if (from.current) set(from.current.width + from.current.x - event.clientX)
  }
  const end = () => {
    from.current = null
  }
  return (
    <div
      className="code-handle"
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Width of the side"
      aria-valuemin={SIDE_LEAST}
      aria-valuemax={Number.isFinite(most) ? most : width}
      aria-valuenow={width}
      title="Drag, or press ← and →, to make the side wider"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture?.(event.pointerId)
        from.current = { x: event.clientX, width }
      }}
      onPointerMove={onMove}
      onPointerUp={end}
      onPointerCancel={end}
    />
  )
}
