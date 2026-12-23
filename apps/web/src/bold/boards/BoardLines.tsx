import type { BoardItem, BoardLink } from '@score/contract'
import { memo } from 'react'
import { edgePoint } from './board-geometry.ts'

const Line = memo(function Line({ from, to }: { from: BoardItem; to: BoardItem }) {
  const start = edgePoint(from, to)
  const end = edgePoint(to, from)
  return <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} markerEnd="url(#board-arrow)" />
})

/** The connections, behind all cards; a frame lets them through. */
export function BoardLines({
  links,
  byId,
  size,
}: {
  links: readonly BoardLink[]
  byId: ReadonlyMap<string, BoardItem>
  size: { w: number; h: number }
}) {
  return (
    <svg className="board-lines" width={size.w} height={size.h} aria-hidden="true">
      <defs>
        <marker
          id="board-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0 0L10 5L0 10z" />
        </marker>
      </defs>
      {links.map((link) => {
        const from = byId.get(link.from)
        const to = byId.get(link.to)
        return from && to ? <Line key={link.id} from={from} to={to} /> : null
      })}
    </svg>
  )
}
