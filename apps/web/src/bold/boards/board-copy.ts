import {
  boardImageSize,
  boardLayerOf,
  type Board,
  type BoardAuthor,
  type BoardChange,
  type BoardItem,
  type BoardLink,
  type StoredBoardChange,
} from '@score/contract'

// This browser's copy of a board as the server has it (contract section 28, "Applying them"). Pure.

export const YOU: BoardAuthor = { kind: 'person', id: 'you', name: 'You' }

export interface BoardCopy {
  seq: number
  items: ReadonlyMap<string, BoardItem>
  links: ReadonlyMap<string, BoardLink>
}

const byId = <T extends { id: string }>(list: readonly T[]) =>
  new Map(list.map((one) => [one.id, one]))

export const copyOf = ({
  seq,
  items,
  links,
}: Pick<Board, 'seq' | 'items' | 'links'>): BoardCopy => ({
  seq,
  items: byId(items),
  links: byId(links),
})

/** What a change means for somebody who draws it: the number, who it is by, and the layer that the server gave it. */
export type Drawn = Pick<StoredBoardChange, 'seq' | 'by' | 'owner' | 'layer' | 'within'>

/** One change on two maps that are the caller's own. One about a card or connection that isn't there changes nothing. */
export function draw(
  items: Map<string, BoardItem>,
  links: Map<string, BoardLink>,
  change: BoardChange,
  { seq, by, owner, layer, within }: Drawn,
): void {
  const set = (id: string, fields: Partial<BoardItem>) => {
    const item = items.get(id)
    if (item) items.set(id, { ...item, ...fields })
  }
  switch (change.type) {
    case 'add':
      items.set(change.item.id, {
        ...change.item,
        ...{ textRev: seq, layer: layer ?? boardLayerOf(change, seq)!, by: owner ?? by },
        within,
      })
      return
    case 'move':
      return set(change.id, { x: change.x, y: change.y })
    case 'size': {
      const image = items.get(change.id)?.image
      return image && set(change.id, boardImageSize(image, change.w))
    }
    case 'text':
      return set(change.id, { text: change.text, textRev: seq })
    case 'layer':
      return set(change.id, { layer: layer ?? boardLayerOf(change, seq)!, within })
    case 'delete':
      items.delete(change.id)
      for (const { id, from, to } of [...links.values()])
        if (from === change.id || to === change.id) links.delete(id)
      return
    case 'connect': {
      const { id, from, to } = change
      links.set(id, { id, from, to, by: owner ?? by })
      return
    }
    case 'disconnect':
      links.delete(change.id)
  }
}

export const connected = (
  links: Iterable<Pick<BoardLink, 'from' | 'to'>>,
  from: string,
  to: string,
): boolean => {
  for (const link of links) if (link.from === from && link.to === to) return true
  return false
}
