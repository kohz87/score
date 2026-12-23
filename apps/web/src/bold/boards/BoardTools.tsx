import type { ReactNode } from 'react'
import { ZOOM, zoomed, type DrawnKind } from './board-geometry.ts'

const ADD: [DrawnKind, string][] = [
  ['sticky', 'Sticky'],
  ['box', 'Box'],
  ['frame', 'Frame'],
]

/** Where the focus goes back to when a dialog closes. */
export const EXPORT_BUTTON = 'board-export'
export const KEYS_BUTTON = 'board-keys'

/** On a phone there is no room for it; the name of the button keeps it. */
const Plus = () => <span className="board-plus">+ </span>

/** The tool row. */
export function BoardTools({
  connecting,
  canDelete,
  canUndo,
  zoom,
  onAdd,
  onImage,
  onConnect,
  onDelete,
  onUndo,
  onZoom,
  onKeys,
  onExport,
  children,
}: {
  /** `first`: a click on the first card is waited for; `second`: on the target. */
  connecting: 'first' | 'second' | null
  canDelete: boolean
  canUndo: boolean
  zoom: number
  onAdd: (kind: DrawnKind) => void
  onImage: () => void
  onConnect: () => void
  onDelete: () => void
  onUndo: () => void
  onZoom: (zoom: number) => void
  onKeys: () => void
  onExport: () => void
  /** What stands with Undo: what agents have just drawn, where there is no panel for it. */
  children?: ReactNode
}) {
  return (
    <div className="board-tools" role="group" aria-label="Tools">
      {ADD.map(([kind, label]) => (
        <button
          key={kind}
          type="button"
          className="board-tool"
          aria-label={`+ ${label}`}
          onClick={() => onAdd(kind)}
        >
          <Plus />
          {label}
        </button>
      ))}
      <button type="button" className="board-tool" aria-label="+ Image" onClick={onImage}>
        <Plus />
        Image
      </button>
      <button
        type="button"
        className="board-tool board-tool-connect"
        aria-pressed={connecting !== null}
        onClick={onConnect}
      >
        {connecting === null
          ? '→ Connect'
          : connecting === 'first'
            ? 'Click the first card'
            : 'Now click the target'}
      </button>
      <button type="button" className="board-tool" disabled={!canDelete} onClick={onDelete}>
        Delete
      </button>
      <span className="board-undo">
        <button type="button" className="board-tool" disabled={!canUndo} onClick={onUndo}>
          Undo
        </button>
        {children}
      </span>
      <span className="board-end">
        <button type="button" className="board-quiet" id={KEYS_BUTTON} onClick={onKeys}>
          Keys
        </button>
        <span className="board-zooms">
          <button
            type="button"
            className="board-zoom"
            aria-label="Zoom out"
            disabled={zoom <= ZOOM.min}
            onClick={() => onZoom(zoomed(zoom, -ZOOM.step))}
          >
            −
          </button>
          <span className="board-percent">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="board-zoom"
            aria-label="Zoom in"
            disabled={zoom >= ZOOM.max}
            onClick={() => onZoom(zoomed(zoom, ZOOM.step))}
          >
            +
          </button>
        </span>
        <button type="button" className="board-tool" id={EXPORT_BUTTON} onClick={onExport}>
          Export
        </button>
      </span>
    </div>
  )
}
