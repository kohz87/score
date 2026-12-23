import { randomUUID } from 'node:crypto'
import { boardImageSize, type Board, type BoardChange } from '@score/contract'
import fc from 'fast-check'
import { card, PICTURES } from './helpers.ts'

/** What to do, before it is known which cards there are: numbers that pick among them. */
export interface Wish {
  kind: BoardChange['type']
  a: number
  b: number
  n: number
}
const nat = fc.nat({ max: 999 })
export const wishes: fc.Arbitrary<Wish> = fc.record({
  kind: fc.oneof(
    { weight: 3, arbitrary: fc.constant('add' as const) },
    { weight: 2, arbitrary: fc.constantFrom('move' as const, 'text' as const, 'layer' as const) },
    { weight: 2, arbitrary: fc.constant('size' as const) },
    { weight: 2, arbitrary: fc.constant('connect' as const) },
    { weight: 1, arbitrary: fc.constantFrom('delete' as const, 'disconnect' as const) },
  ),
  ...{ a: nat, b: nat, n: nat },
})

/** New frames only, for tests of what lies in what. */
export const frames: fc.Arbitrary<Wish> = fc.record({
  ...{ kind: fc.constant('add' as const), a: fc.constant(1), b: nat, n: nat },
})

/** Every id that was ever on the board: some wishes name what is long gone, or was never seen by this writer. */
export interface Ids {
  cards: string[]
  links: string[]
}

/**
 * The wish as a change, drawn on the copy that this writer sees. `mark` stands in each text and is the rest of each `x`
 * and each width divided by 10, so that every value says who set it.
 */
export function changeOf(
  { kind, a, b, n }: Wish,
  seen: Pick<Board, 'items' | 'links'>,
  ids: Ids,
  mark: number,
): BoardChange | undefined {
  const items = seen.items.map(({ id }) => id)
  const pick = (own: string[], all: string[], at: number) => {
    const from = at % 5 === 0 || own.length === 0 ? all : own
    return from[at % (from.length || 1)]
  }
  const x = n * 10 + mark
  if (kind === 'add') {
    // Now and then an id that was used before.
    const again = a % 11 === 0 ? ids.cards[b % (ids.cards.length || 1)] : undefined
    // Only a person adds an image; its width says who set it, like `x`.
    if (mark === 0 && a % 3 === 0) {
      const image = PICTURES[b % PICTURES.length]!
      const size = boardImageSize(image, widthOf(n, mark))
      const item = { ...{ id: again ?? randomUUID(), kind: 'image' as const, x, y: b }, ...size }
      if (!again) ids.cards.push(item.id)
      return { type: 'add', item: card({ ...item, image, text: `${mark}: ${n}` }) }
    }
    const kind = a % 4 === 1 ? 'frame' : 'sticky'
    // Of three sizes, so that some are opened inside another.
    const size = (kind === 'frame' ? [180, 1_500, 3_990][n % 3]! : 180) + mark
    const item = card({
      ...{ id: again ?? randomUUID(), kind, x, y: b, text: `${mark}: ${n}` },
      ...{ w: size, h: kind === 'frame' ? size : 80 },
    })
    if (!again) ids.cards.push(item.id)
    return { type: 'add', item }
  }
  if (kind === 'disconnect') {
    const id = pick(
      seen.links.map((link) => link.id),
      ids.links,
      a,
    )
    return id === undefined ? undefined : { type: 'disconnect', id }
  }
  const id = pick(items, ids.cards, a)
  if (id === undefined) return undefined
  switch (kind) {
    case 'move':
      return { type: 'move', id, x, y: b }
    case 'size':
      // From the right side, from the lower corner or from the upper left one.
      return {
        ...{ type: 'size', id, w: widthOf(n, mark) },
        ...(b % 3 > 0 && { h: 20 + b }),
        ...(b % 3 > 1 && { x, y: b }),
      }
    case 'text': {
      const baseRev = seen.items.find((item) => item.id === id)?.textRev ?? 1
      return { type: 'text', id, text: `${mark}: ${n}`, baseRev }
    }
    case 'layer':
      return { type: 'layer', id, to: n % 2 ? 'front' : 'back' }
    case 'delete':
      return { type: 'delete', id }
    case 'connect': {
      const to = pick(items, ids.cards, b)
      if (to === undefined || to === id) return undefined
      const again = n % 11 === 0 ? ids.links[a % (ids.links.length || 1)] : undefined
      const link = again ?? randomUUID()
      if (!again) ids.links.push(link)
      return { type: 'connect', id: link, from: id, to }
    }
  }
}
/** Inside what each of the pictures can have, so that it comes out as it was asked. */
const widthOf = (n: number, mark: number) => 200 + (n % 100) * 10 + mark
export const markOf = (text: string) => Number(text.split(':', 1)[0])
