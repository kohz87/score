import {
  boardLayerOf,
  boardWithinOf,
  compareBoardLayers,
  type BoardItem,
  type BoardNewItem,
} from '@score/contract'
import { covers, type Box } from './board-geometry.ts'

// In which order frames are added so that they lie on each other as they did (RT.U2-9). A new frame opens behind all others, or
// just above the frame it is in, so frames that are added from back to front would lie the other way round. Pure.

/** Above every number of a board. */
const LATER = 1_000_000_000
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * `frames`: from back to front. `order`: how to add them. `back`: those that must then be sent to the back, one after the other,
 * because no order alone does it, for instance when a frame lay under the one it was in; empty most of the time.
 */
export function framesAsListed(
  frames: readonly BoardNewItem[],
  others: Iterable<BoardItem>,
): { order: BoardNewItem[]; back: BoardNewItem[] } {
  const order: BoardNewItem[] = []
  const done = new Set<number>()
  const add = (at: number) => {
    if (done.has(at)) return
    done.add(at)
    // The frames under it that it lies in come first: then it opens above them.
    for (let under = at - 1; under >= 0; under--)
      if (covers(frames[under]!, frames[at]!)) add(under)
    order.push(frames[at]!)
  }
  for (let at = frames.length - 1; at >= 0; at--) add(at)

  const lying = [...others].filter(({ kind }) => kind === 'frame')
  const layers = new Map<string, Pick<BoardItem, 'layer' | 'within'>>()
  order.forEach((item, at) => {
    const change = { type: 'add', item } as const
    const layer = boardLayerOf(change, LATER + at)!
    const by = { kind: 'person', id: 'you', name: 'You' } as const
    const within = boardWithinOf(change, lying)
    lying.push({ ...item, ...{ textRev: 1, layer, within, by } })
    layers.set(item.id, { layer, within })
  })
  const asListed = frames.every((frame, at) =>
    frames
      .slice(at + 1)
      .every(
        (above) =>
          !overlap(frame, above) ||
          compareBoardLayers(layers.get(frame.id)!, layers.get(above.id)!) < 0,
      ),
  )
  return { order, back: asListed ? [] : frames.toReversed() }
}
