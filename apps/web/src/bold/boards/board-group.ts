import { newId } from '../../data/ids.ts'
import { PLACE_MAX, type Box, type Point } from './board-geometry.ts'
import { acted, deleted, type BoardModel } from './board-model.ts'
import type { Clip } from './board-clip.ts'

// Several cards at once (RT.U2-8): where they go together, and one step for all of them, which one Undo takes back. Pure.

const GAP = 20

/** In rows, the tops in a line; not more in a row than there are rows, but at least four. */
export function sideBySide(sizes: readonly Pick<Box, 'w' | 'h'>[]): Box[] {
  const inRow = Math.max(4, Math.ceil(Math.sqrt(sizes.length)))
  let [x, y, high] = [0, 0, 0]
  return sizes.map(({ w, h }, at) => {
    if (at > 0 && at % inRow === 0) {
      y += high + GAP
      x = high = 0
    }
    const box = { x, y, w, h }
    x += w + GAP
    high = Math.max(high, h)
    return box
  })
}

/** The middle for these boxes: that point, unless they reach past what is seen, then they begin where it begins. */
export function seenFirst(boxes: readonly Box[], at: Point, sight: Box): Point {
  const along = (side: 'x' | 'y', long: 'w' | 'h') => {
    const start = Math.min(...boxes.map((box) => box[side]))
    const size = Math.max(...boxes.map((box) => box[side] + box[long])) - start
    return sight[long] > 0 && size + 2 * GAP > sight[long] ? sight[side] + GAP + size / 2 : at[side]
  }
  return { x: along('x', 'w'), y: along('y', 'h') }
}

/** The same boxes around that point, as near as the board's edges allow, and never exactly on a card that lies there already. */
export function placedAround<T extends Box>(
  boxes: readonly T[],
  { x, y }: Point,
  others: Iterable<Point>,
): T[] {
  const [first] = boxes
  if (!first) return []
  const of = (side: 'x' | 'y', long: 'w' | 'h', middle: number) => {
    const places = boxes.map((box) => box[side])
    const [start, last] = [Math.min(...places), Math.max(...places)]
    const end = Math.max(...boxes.map((box) => box[side] + box[long]))
    const within = (by: number) => Math.min(PLACE_MAX - last, Math.max(-start, by))
    return { within, by: within(Math.round(middle - (start + end) / 2)) }
  }
  const [across, down] = [of('x', 'w', x), of('y', 'h', y)]
  const taken = new Set(Array.from(others, (one) => `${one.x} ${one.y}`))
  let by = { x: across.by, y: down.by }
  while (taken.has(`${first.x + by.x} ${first.y + by.y}`)) {
    const next = { x: across.within(by.x + GAP), y: down.within(by.y + GAP) }
    // In the far corner there is no other place.
    if (next.x === by.x && next.y === by.y) break
    by = next
  }
  return boxes.map((box) => ({ ...box, x: box.x + by.x, y: box.y + by.y }))
}

export function addedTogether(model: BoardModel, { cards, links }: Clip): BoardModel {
  const step = newId()
  const next = cards.reduce((now, item) => acted(now, { type: 'add', item }, { step }), model)
  return links.reduce(
    (now, { from, to }) => acted(now, { type: 'connect', id: newId(), from, to }, { step }),
    next,
  )
}

export function deletedTogether(model: BoardModel, ids: Iterable<string>): BoardModel {
  const step = newId()
  return [...ids].reduce((now, id) => deleted(now, id, step), model)
}
