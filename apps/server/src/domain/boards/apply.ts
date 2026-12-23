import {
  boardLayerOf,
  boardSized,
  boardWithinOf,
  type BoardChange,
  type BoardChangeResult,
  type BoardNewItem,
} from '@score/contract'

// What one change does to a board (contract section 28). Pure: the same board and change always give the same answer. The
// store hands in only the cards and connections that the change can touch; a whole board gives the same.

export const BOARD_ITEMS_MAX = 2_000
export const BOARD_LINKS_MAX = 5_000

/** An author as it is stored. The name is looked up when somebody reads it. */
export interface Who {
  kind: 'person' | 'agent'
  id: string
}
export const PERSON: Who = { kind: 'person', id: 'you' }
export const sameWho = (a: Who, b: Who): boolean => a.kind === b.kind && a.id === b.id

export interface Card extends BoardNewItem {
  by: Who
  layer: number
  within?: number[] | undefined
  /** The changes that last set its place, its text and its layer. The size of any card but an image goes with its place. */
  posSeq: number
  textSeq: number
  layerSeq: number
  /** Of an image: the change that last set its size. */
  sizeSeq?: number | undefined
  textBy: Who
  deletedSeq: number | null
}

export interface Line {
  id: string
  from: string
  to: string
  by: Who
  /** The change that put it there. */
  seq: number
  deletedSeq: number | null
}

export interface BoardState {
  seq: number
  /** Deleted ones too, so that a late change of one is told so. */
  cards: ReadonlyMap<string, Card>
  lines: ReadonlyMap<string, Line>
  /** How many stand on the whole board, also when only a part of it is here. */
  count: { cards: number; lines: number }
}
export const emptyBoard = (): BoardState => ({
  seq: 0,
  cards: new Map(),
  lines: new Map(),
  count: { cards: 0, lines: 0 },
})

/** What an undo needs: the fields as they were, or all of a deleted card with its connections. */
export interface Before {
  card?: Partial<Card>
  /** Of an `add` or a `layer`: the `within` that the card has from this change on. It has no column of its own. */
  within?: number[]
  lines?: Pick<Line, 'id' | 'from' | 'to' | 'by'>[]
}
const asItWas = ({ id, from, to, by }: Line) => ({ id, from, to, by })

export type Outcome =
  | Exclude<BoardChangeResult, { status: 'conflict' }>
  | { status: 'conflict'; current: string; currentRev: number; by: Who }

export interface Applied {
  /** The board that was handed in when nothing changed. */
  board: BoardState
  result: Outcome
  before: Before | null
}

/** Only an undo has it: whose the card or connection was and is again, and where the card lay. */
export interface Back {
  by?: Who
  layer?: number
  within?: number[] | undefined
}

/**
 * Whether a new size counts as a new place too. The table keeps the number of a size for images alone, so the place and size of any
 * other card are one thing for an undo: whoever moved it since also keeps its size.
 */
export const setsPlace = (
  { x, y }: Extract<BoardChange, { type: 'size' }>,
  { image }: Pick<Card, 'image'>,
): boolean => !image || x !== undefined || y !== undefined

export const FULL_OF_CARDS =
  'This board is full: it holds 2,000 cards. Delete some or start another board.'
export const FULL_OF_LINES =
  'This board is full: it holds 5,000 connections. Delete some or start another board.'

export function applyChange(board: BoardState, change: BoardChange, by: Who, back?: Back): Applied {
  const seq = board.seq + 1
  const stays = (result: Outcome): Applied => ({ board, result, before: null })
  const gone = () => stays({ status: 'gone' })
  const refused = (reason: string) => stays({ status: 'refused', reason })
  const applied = (next: Partial<BoardState>, before: Before | null): Applied => ({
    board: { ...board, ...next, seq },
    result: { status: 'applied', seq },
    before,
  })
  const withCard = (card: Card) => new Map(board.cards).set(card.id, card)
  const withLine = (line: Line) => new Map(board.lines).set(line.id, line)
  const standing = (id: string) => {
    const card = board.cards.get(id)
    return card?.deletedSeq === null ? card : undefined
  }

  switch (change.type) {
    case 'add': {
      const known = board.cards.get(change.item.id)
      if (known && known.deletedSeq === null) return refused('This card is on the board already.')
      if (known && !back) return gone()
      if (board.count.cards >= BOARD_ITEMS_MAX) return refused(FULL_OF_CARDS)
      const within = back
        ? back.within
        : boardWithinOf(
            change,
            [...board.cards.values()].filter(({ deletedSeq }) => deletedSeq === null),
          )
      const card: Card = {
        ...change.item,
        ...{ by: back?.by ?? by, layer: back?.layer ?? boardLayerOf(change, seq)!, textBy: by },
        within,
        ...{ posSeq: seq, textSeq: seq, layerSeq: seq, deletedSeq: null },
        ...(change.item.image && { sizeSeq: seq }),
      }
      const count = { ...board.count, cards: board.count.cards + 1 }
      return applied({ cards: withCard(card), count }, within ? { within } : null)
    }
    case 'move': {
      const card = standing(change.id)
      if (!card) return gone()
      const { x, y, posSeq } = card
      return applied(
        { cards: withCard({ ...card, x: change.x, y: change.y, posSeq: seq }) },
        { card: { x, y, posSeq } },
      )
    }
    case 'size': {
      const card = standing(change.id)
      if (!card) return gone()
      const { image, x, y, w, h, posSeq, sizeSeq } = card
      const places = setsPlace(change, card)
      return applied(
        {
          cards: withCard({
            ...{ ...card, ...boardSized(card, change) },
            ...(places && { posSeq: seq }),
            ...(image && { sizeSeq: seq }),
          }),
        },
        { card: { w, h, ...(places && { x, y, posSeq }), ...(image && { sizeSeq }) } },
      )
    }
    case 'text': {
      const card = standing(change.id)
      if (!card) return gone()
      const { text, textSeq } = card
      if (change.baseRev !== textSeq)
        return stays({ status: 'conflict', current: text, currentRev: textSeq, by: card.textBy })
      return applied(
        { cards: withCard({ ...card, text: change.text, textSeq: seq, textBy: by }) },
        { card: { text, textSeq } },
      )
    }
    case 'layer': {
      const card = standing(change.id)
      if (!card) return gone()
      const { layer, within, layerSeq } = card
      const next = back?.layer ?? boardLayerOf(change, seq)!
      return applied(
        { cards: withCard({ ...card, layer: next, within: back?.within, layerSeq: seq }) },
        { card: { layer, within, layerSeq }, ...(back?.within && { within: back.within }) },
      )
    }
    case 'delete': {
      const card = standing(change.id)
      if (!card) return gone()
      const lost = [...board.lines.values()].filter(
        (line) => line.deletedSeq === null && (line.from === card.id || line.to === card.id),
      )
      const lines = new Map(board.lines)
      for (const line of lost) lines.set(line.id, { ...line, deletedSeq: seq })
      const count = { cards: board.count.cards - 1, lines: board.count.lines - lost.length }
      return applied(
        { cards: withCard({ ...card, deletedSeq: seq }), lines, count },
        { card, lines: lost.map(asItWas) },
      )
    }
    case 'connect': {
      const { id, from, to } = change
      if (!standing(from) || !standing(to)) return gone()
      for (const line of board.lines.values())
        if (line.deletedSeq === null && line.from === from && line.to === to)
          return stays({ status: 'applied', seq: line.seq })
      const known = board.lines.get(id)
      if (known && known.deletedSeq === null)
        return refused('This connection is on the board already, between other cards.')
      if (known && !back) return gone()
      if (board.count.lines >= BOARD_LINKS_MAX) return refused(FULL_OF_LINES)
      const line: Line = { id, from, to, by: back?.by ?? by, seq, deletedSeq: null }
      const count = { ...board.count, lines: board.count.lines + 1 }
      return applied({ lines: withLine(line), count }, null)
    }
    case 'disconnect': {
      const line = board.lines.get(change.id)
      if (line?.deletedSeq !== null) return gone()
      const count = { ...board.count, lines: board.count.lines - 1 }
      return applied(
        { lines: withLine({ ...line, deletedSeq: seq }), count },
        { lines: [asItWas(line)] },
      )
    }
  }
}
