import type { BoardItemKind } from '@score/contract'
import { ZOOM, zoomed } from './board-geometry.ts'

const ADD: [BoardItemKind, string][] = [
  ['sticky', '+ Sticky'],
  ['box', '+ Box'],
  ['frame', '+ Frame'],
]

/** Where the focus goes back to when the dialog closes. */
export const EXPORT_BUTTON = 'board-export'

/** The tool row. */
export function BoardTools({
  connecting,
  canDelete,
  canUndo,
  zoom,
  onAdd,
  onConnect,
  onDelete,
  onUndo,
  onZoom,
  onExport,
}: {
  /** `first`: a click on the first card is waited for; `second`: on the target. */
  connecting: 'first' | 'second' | null
  canDelete: boolean
  canUndo: boolean
  zoom: number
  onAdd: (kind: BoardItemKind) => void
  onConnect: () => void
  onDelete: () => void
  onUndo: () => void
  onZoom: (zoom: number) => void
  onExport: () => void
}) {
  return (
    <div className="board-tools" role="group" aria-label="Tools">
      {ADD.map(([kind, label]) => (
        <button key={kind} type="button" className="board-tool" onClick={() => onAdd(kind)}>
          {label}
        </button>
      ))}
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
      <button type="button" className="board-tool" disabled={!canUndo} onClick={onUndo}>
        Undo
      </button>
      <span className="board-gap" />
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
    </div>
  )
}
