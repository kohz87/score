import type { BoardItem, BoardLink } from '@score/contract'
import { memo } from 'react'
import { edgePoint } from './board-geometry.ts'

const Line = memo(function Line({
  from,
  to,
  chosen,
}: {
  from: BoardItem
  to: BoardItem
  chosen: boolean
}) {
  const start = edgePoint(from, to)
  const end = edgePoint(to, from)
  return (
    <line
      {...{ x1: start.x, y1: start.y, x2: end.x, y2: end.y }}
      data-selected={chosen || undefined}
      markerEnd={`url(#board-arrow${chosen ? '-chosen' : ''})`}
    />
  )
})

/** The connections, behind all cards; a frame lets them through. */
export function BoardLines({
  links,
  byId,
  size,
  selected,
}: {
  links: readonly BoardLink[]
  byId: ReadonlyMap<string, BoardItem>
  size: { w: number; h: number }
  selected: string | null
}) {
  return (
    <svg className="board-lines" width={size.w} height={size.h} aria-hidden="true">
      <defs>
        {['board-arrow', 'board-arrow-chosen'].map((id) => (
          <marker
            key={id}
            id={id}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10z" />
          </marker>
        ))}
      </defs>
      {links.map((link) => {
        const from = byId.get(link.from)
        const to = byId.get(link.to)
        return from && to ? (
          <Line key={link.id} from={from} to={to} chosen={link.id === selected} />
        ) : null
      })}
    </svg>
  )
}
