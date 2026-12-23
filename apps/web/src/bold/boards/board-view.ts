import {
  boardImageSize,
  boardLayerOf,
  boardWithinOf,
  compareBoardLayers,
  type BoardItem,
  type BoardLink,
} from '@score/contract'
import { connected, draw, YOU } from './board-copy.ts'
import type { BoardModel } from './board-model.ts'
import { hiddenOf } from './undo-list.ts'

// What is drawn of a board: the server's copy, one's own changes on top, and the card being dragged on top of that.

export interface SeenItem {
  item: BoardItem
  /** 1 for the card at the back. */
  rank: number
}
export interface BoardView {
  /** In an order that never changes while a card stands: a redrawn row would lose a click or the text field. */
  items: readonly SeenItem[]
  links: readonly BoardLink[]
  byId: ReadonlyMap<string, BoardItem>
}

/** Above every number of a server: one's own new card lies in front of all, or behind them, until it has its real layer. */
const OWN = 1_000_000_000

export function viewOf(model: BoardModel): BoardView {
  const { server, waiting, draft, drag } = model
  const hidden = hiddenOf(model)
  const items = new Map(server.items)
  const links = new Map(server.links)
  waiting.forEach(({ changeId, change, card, seq }, at) => {
    if (hidden.has(changeId)) return
    // The server's copy has it by now under the same id, or another connection says the same.
    if (change.type === 'add' && items.has(change.item.id)) return
    if (change.type === 'connect') {
      if (!items.has(change.from) || !items.has(change.to)) return
      if (links.has(change.id) || connected(links.values(), change.from, change.to)) return
    }
    // A text whose card is gone stays in sight until the server has answered.
    if (change.type === 'text' && card && !items.has(change.id)) items.set(change.id, seen(card))
    const own = OWN + at
    const layer = boardLayerOf(change, own)
    const within = boardWithinOf(change, items.values())
    draw(items, links, change, { seq: seq ?? own, by: YOU, owner: null, layer, within })
  })
  // Whoever is typing goes on typing when somebody deletes the card.
  if (draft && !items.has(draft.id)) items.set(draft.id, seen(draft.card))
  if (drag && 'w' in drag) {
    const item = items.get(drag.id)
    if (item?.image) items.set(drag.id, { ...item, ...boardImageSize(item.image, drag.w) })
  } else if (drag)
    for (const [id, at] of drag.places) {
      const item = items.get(id)
      if (item) items.set(id, { ...item, ...at })
    }

  const ranks = new Map(
    [...items.values()]
      .sort((a, b) => compareBoardLayers(a, b) || compare(a.id, b.id))
      .map(({ id }, at) => [id, at + 1]),
  )
  return {
    items: [...items.values()]
      .sort((a, b) => compare(a.id, b.id))
      .map((item) => ({ item, rank: ranks.get(item.id)! })),
    links: [...links.values()].filter(({ from, to }) => items.has(from) && items.has(to)),
    byId: items,
  }
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const seen = (card: Omit<BoardItem, 'textRev' | 'layer' | 'by'>): BoardItem => ({
  ...{ textRev: 1, layer: 0, by: YOU },
  ...card,
})
