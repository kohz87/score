import { BOARD_CHANGES_PER_STEP, type BoardNewItem } from '@score/contract'
import { newId } from '../../data/ids.ts'
import type { Clip } from './board-clip.ts'
import { PLACE_MAX, type Box, type Point } from './board-geometry.ts'
import { framesAsListed } from './board-layers.ts'
import { acted, actedTogether, type BoardModel } from './board-model.ts'
import { viewOf } from './board-view.ts'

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

/** Cards from back to front, as Copy lists them: they lie on each other as they did, frames too. */
export function addedTogether(model: BoardModel, { cards, links }: Clip): BoardModel {
  const isFrame = ({ kind }: BoardNewItem) => kind === 'frame'
  const others = cards.filter((card) => !isFrame(card))
  const { order, back } = framesAsListed(cards.filter(isFrame), viewOf(model).byId.values())
  const changes = [
    ...[...order, ...others].map((item) => ({ type: 'add', item }) as const),
    ...links.map(({ from, to }) => ({ type: 'connect', id: newId(), from, to }) as const),
  ]
  const layers = back.map(({ id }) => ({ type: 'layer', id, to: 'back' }) as const)
  const fits = changes.length + layers.length <= BOARD_CHANGES_PER_STEP
  return actedTogether(model, fits ? [...changes, ...layers] : changes)
}

/** Deleting a card answers what it asked. */
export function deletedTogether(model: BoardModel, ids: ReadonlySet<string>): BoardModel {
  return actedTogether(
    {
      ...model,
      questions: model.questions.filter(({ id }) => !ids.has(id)),
      draft: model.draft && ids.has(model.draft.id) ? null : model.draft,
    },
    [...ids].map((id) => ({ type: 'delete', id })),
  )
}

/** What is dragged is let go: one move for each card, together one act, or one new size; and none when it is as it was. */
export function dropped(model: BoardModel, from: ReadonlyMap<string, Box>): BoardModel {
  const { drag } = model
  if (!drag) return model
  const next = { ...model, drag: null }
  if ('w' in drag) {
    const { id, w, h } = drag
    const old = from.get(id)
    const other = (side: 'x' | 'y') => drag[side] !== undefined && drag[side] !== old?.[side]
    const places = { ...(other('x') && { x: drag.x }), ...(other('y') && { y: drag.y }) }
    const same = w === old?.w && (h === undefined || h === old.h) && !other('x') && !other('y')
    if (same) return next
    return acted(next, { type: 'size', id, w, ...(h !== undefined && { h }), ...places })
  }
  const moves = [...drag.places]
    .filter(([id, { x, y }]) => x !== from.get(id)?.x || y !== from.get(id)?.y)
    .map(([id, { x, y }]) => ({ type: 'move', id, x, y }) as const)
  return moves.length === 1 ? acted(next, moves[0]!) : actedTogether(next, moves)
}
