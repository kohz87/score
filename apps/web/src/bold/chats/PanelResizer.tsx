import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

export type PanelResizerProps = {
  width: number
  min: number
  max: number
  onWidth: (width: number) => void
  onReset: () => void
  /** Returns true when the key was used (the default is then prevented). */
  onKey: (key: string, shift: boolean) => boolean
  /** The room's right edge in page pixels; a drag sets the width to this edge minus the pointer. */
  rightEdge: () => number
  /** Full screen keeps the separator mounted but out of sight. */
  hidden?: boolean
}

/** The separator between the room and the side panel. Drag, double-click, or the keys in panel-model. */
export function PanelResizer({
  width,
  min,
  max,
  onWidth,
  onReset,
  onKey,
  rightEdge,
  hidden = false,
}: PanelResizerProps) {
  const [dragging, setDragging] = useState(false)
  // A ref, not state, so a move made before the next render still counts as part of the drag.
  const activeRef = useRef(false)

  function endDrag() {
    activeRef.current = false
    setDragging(false)
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    // Without this a drag selects the text it passes over; focus then has to be asked for.
    event.preventDefault()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    activeRef.current = true
    setDragging(true)
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!activeRef.current) return
    onWidth(rightEdge() - event.clientX)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Alt+Left is the browser's Back, and the other two have meanings of their own.
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (onKey(event.key, event.shiftKey)) event.preventDefault()
  }

  return (
    <div
      className={dragging ? 'bold-panel-resizer drag' : 'bold-panel-resizer'}
      role="separator"
      aria-orientation="vertical"
      aria-label="Panel width"
      aria-controls="bold-side-panel"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      hidden={hidden}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  )
}
