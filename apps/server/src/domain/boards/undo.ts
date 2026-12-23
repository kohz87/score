import type { DatabaseSync } from 'node:sqlite'
import type { BoardChange, BoardUndoResponse } from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import {
  BOARD_ITEMS_MAX,
  BOARD_LINKS_MAX,
  FULL_OF_CARDS,
  FULL_OF_LINES,
  PERSON,
  sameWho,
  setsPlace,
  type Back,
  type BoardState,
  type Card,
  type Line,
  type Who,
} from './apply.ts'
import { nameOf } from './names.ts'
import { keepAnswer, keptAnswer } from './receipts.ts'
import {
  beforeOf,
  changedSince,
  changeRow,
  firstOfRun,
  openBoard,
  outlineSince,
  takenBackBy,
  withPart,
  writeChange,
  type Stamp,
} from './store.ts'

// Undo is the opposite of one change as new changes, and only while nobody else has worked on the same thing since.

type Undone = BoardUndoResponse & { drafts: DomainEventDraft[] }
interface History {
  rows: ReturnType<typeof outlineSince>
  /** The numbers that were taken back. */
  undone: Set<number | null>
}
/** A change that takes something back, on the part of the board that it needs. */
interface Step {
  change: BoardChange
  back?: Back
  part: (board: BoardState) => BoardState
}
type Field = 'posSeq' | 'textSeq' | 'layerSeq' | 'sizeSeq'

const NO_SUCH_CHANGE = 'There is no such change on this board.'
const NOT_YOURS = 'Only the one who made a change can take it back.'
const UNDONE = 'This was taken back already.'
const WAS_UNDO = 'An undo can’t be taken back.'
const CARD_GONE = 'This card was deleted since.'
const LINE_GONE = 'This connection was removed since.'
const END_GONE = 'A card at one end of this connection was deleted since.'
const CONNECTED = 'These two cards were connected again since.'

/** One's own changes, newest first: those of one act together. */
export function undoChanges(
  sqlite: DatabaseSync,
  boardId: string,
  seqs: readonly number[],
  by: Who,
  changeId: string,
  now: string,
): Undone {
  return answered(sqlite, boardId, changeId, now, () => {
    const targets: number[] = []
    const stayed: BoardUndoResponse['stayed'] = []
    for (const seq of [...new Set(seqs)].sort((a, b) => b - a)) {
      const row = changeRow(sqlite, boardId, seq)
      if (!row) stayed.push({ seq, reason: NO_SUCH_CHANGE })
      else if (!sameWho({ kind: row.byKind, id: row.byId }, by))
        stayed.push({ seq, reason: NOT_YOURS })
      else targets.push(seq)
    }
    return { targets, stayed, by }
  })
}

/** Everything one run of an agent did, newest first. Only the person may ask for it. */
export function undoRun(
  sqlite: DatabaseSync,
  boardId: string,
  runId: string,
  changeId: string,
  now: string,
): Undone {
  return answered(sqlite, boardId, changeId, now, () => {
    const first = firstOfRun(sqlite, boardId, runId)
    if (first === undefined) return { targets: [], stayed: [], by: PERSON }
    const outline = outlineSince(sqlite, boardId, first)
    const undone = new Set(outline.map(({ undoes }) => undoes))
    const targets = outline
      .filter((row) => row.runId === runId && !undone.has(row.seq))
      .map(({ seq }) => seq)
      .reverse()
    return { targets, stayed: [], by: PERSON }
  })
}

/** The same request again gets the first answer. */
function answered(
  sqlite: DatabaseSync,
  boardId: string,
  changeId: string,
  now: string,
  plan: () => { targets: number[]; stayed: BoardUndoResponse['stayed']; by: Who },
): Undone {
  const start = openBoard(sqlite, boardId)
  const kept = keptAnswer.undo(sqlite, boardId, changeId)
  if (kept) return { ...kept, seq: start.seq, drafts: [] }
  const taken = takenBackBy(sqlite, boardId, changeId)
  if (taken) {
    const undone = taken.filter((seq) => seq !== null)
    if (undone.length < taken.length)
      throw new HttpError(409, 'conflict', 'That request was already used for another change.')
    return { seq: start.seq, undone, stayed: [], drafts: [] }
  }

  const { targets, stayed, by } = plan()
  const rows = targets.length ? outlineSince(sqlite, boardId, Math.min(...targets)) : []
  const history: History = { rows, undone: new Set(rows.map(({ undoes }) => undoes)) }
  const undone: number[] = []
  let board = start
  for (const seq of targets) {
    const steps = opposite(sqlite, boardId, board, history, seq, by)
    if (typeof steps === 'string') {
      stayed.push({ seq, reason: steps })
      continue
    }
    for (const { change, back, part } of steps) {
      const nth = board.seq - start.seq + 1
      const stamp: Stamp = {
        ...{ changeId: nth === 1 ? changeId : `${changeId}.${nth}`, undoes: seq },
        ...{ by, runId: null, now },
      }
      const { board: next, result } = writeChange(sqlite, boardId, part(board), change, stamp, back)
      // `opposite` has looked at everything that could refuse it; so none of the undo is written if one does.
      if (result.status !== 'applied' || next.seq !== board.seq + 1)
        throw new Error(`Undo of change ${seq} came out as ${result.status}`)
      board = next
    }
    undone.push(seq)
  }
  const answer: BoardUndoResponse = { seq: board.seq, undone, stayed }
  keepAnswer(sqlite, 'undo', boardId, changeId, answer, now)
  return { ...answer, drafts: changedSince(sqlite, boardId, start.seq) }
}

/** What takes the change back, or the sentence that says why it stays. */
function opposite(
  sqlite: DatabaseSync,
  boardId: string,
  board: BoardState,
  history: History,
  seq: number,
  caller: Who,
): Step[] | string {
  const row = changeRow(sqlite, boardId, seq)!
  if (row.undoes !== null) return WAS_UNDO
  if (history.undone.has(seq)) return UNDONE
  const { change } = row
  const maker: Who = { kind: row.byKind, id: row.byId }
  const load = (wanted: BoardChange) => (now: BoardState) => withPart(sqlite, boardId, now, wanted)
  const step = (wanted: BoardChange, back?: Back): Step => ({
    change: wanted,
    part: load(wanted),
    ...(back && { back }),
  })
  const changedBy = (who: Who) => {
    const { name } = nameOf(sqlite)(who)
    const has = who.kind === 'person' && sameWho(who, caller) ? 'have' : 'has'
    return `${name} ${has} changed this card since.`
  }
  const standing = (id: string): Card | undefined => {
    const card = load({ type: 'move', id, x: 0, y: 0 })(board).cards.get(id)
    return card?.deletedSeq === null ? card : undefined
  }
  /** The card, if this change is still the last that set the field. */
  const unchanged = (id: string, field: Field): Card | string => {
    const card = standing(id)
    if (!card) return CARD_GONE
    const last = lastToSet(sqlite, boardId, card[field]!, field)
    if (last === seq) return card
    const other = changeRow(sqlite, boardId, last)!
    return changedBy({ kind: other.byKind, id: other.byId })
  }
  const before = beforeOf(sqlite, boardId, seq)

  switch (change.type) {
    case 'add': {
      const { id } = change.item
      if (!standing(id)) return CARD_GONE
      const other = workedOn(history, id, seq, maker)
      return other ? changedBy(other) : [step({ type: 'delete', id })]
    }
    case 'move': {
      const card = unchanged(change.id, 'posSeq')
      if (typeof card === 'string') return card
      return [step({ type: 'move', id: card.id, x: before.card!.x!, y: before.card!.y! })]
    }
    case 'size': {
      const now = standing(change.id)
      if (!now) return CARD_GONE
      const places = setsPlace(change, now)
      for (const field of ['sizeSeq', 'posSeq'] as const) {
        const card = (field === 'sizeSeq' ? now.image : places) ? unchanged(now.id, field) : now
        if (typeof card === 'string') return card
      }
      const { x, y, w, h } = before.card as Card
      const rest = { ...(!now.image && { h }), ...(places && { x, y }) }
      return [step({ type: 'size', id: now.id, w, ...rest })]
    }
    case 'text': {
      const card = unchanged(change.id, 'textSeq')
      if (typeof card === 'string') return card
      const text = before.card!.text!
      return [step({ type: 'text', id: card.id, text, baseRev: card.textSeq })]
    }
    case 'layer': {
      const card = unchanged(change.id, 'layerSeq')
      if (typeof card === 'string') return card
      const to = change.to === 'front' ? 'back' : 'front'
      const { layer, within } = before.card as Card
      return [step({ type: 'layer', id: card.id, to }, { layer, within })]
    }
    case 'delete':
      return broughtBack(board, before.card as Card, before.lines ?? [], standing)
    case 'connect':
      return lineStands(sqlite, boardId, board, change.id)
        ? [step({ type: 'disconnect', id: change.id })]
        : LINE_GONE
    case 'disconnect': {
      const line = before.lines![0]!
      if (!standing(line.from) || !standing(line.to)) return END_GONE
      const again: BoardChange = { type: 'connect', id: line.id, from: line.from, to: line.to }
      for (const other of load(again)(board).lines.values())
        if (other.deletedSeq === null) return CONNECTED
      if (board.count.lines >= BOARD_LINKS_MAX) return FULL_OF_LINES
      return [step(again, { by: line.by })]
    }
  }
}

function lineStands(sqlite: DatabaseSync, boardId: string, board: BoardState, id: string): boolean {
  const { lines } = withPart(sqlite, boardId, board, { type: 'disconnect', id })
  return lines.get(id)?.deletedSeq === null
}

/** A deleted card, and those of its connections whose other end is still there. */
function broughtBack(
  board: BoardState,
  card: Card,
  lines: Pick<Line, 'id' | 'from' | 'to' | 'by'>[],
  standing: (id: string) => Card | undefined,
): Step[] | string {
  const { id, kind, x, y, w, h, colour, text, image, by, layer, within } = card
  const ends = new Map<string, Card>([[id, card]])
  for (const { from, to } of lines) {
    const end = from === id ? to : from
    const other = ends.get(end) ?? standing(end)
    if (other) ends.set(end, other)
  }
  const kept = lines.filter(({ from, to }) => ends.has(from) && ends.has(to))
  if (board.count.cards >= BOARD_ITEMS_MAX) return FULL_OF_CARDS
  if (board.count.lines + kept.length > BOARD_LINKS_MAX) return FULL_OF_LINES
  // The card stood nowhere until now, so no other connection of it can be there: each step gets only what it names.
  // Loading would read the board's connections once for each of them.
  return [
    {
      change: {
        type: 'add',
        item: { id, kind, x, y, w, h, colour, text, ...(image && { image }) },
      },
      back: { by, layer, within },
      part: (now) => ({
        ...now,
        cards: new Map([[id, { ...card, deletedSeq: board.seq }]]),
        lines: new Map(),
      }),
    },
    ...kept.map((line): Step => {
      const old: Line = { ...line, seq: 0, deletedSeq: board.seq }
      return {
        change: { type: 'connect', id: line.id, from: line.from, to: line.to },
        back: { by: line.by },
        part: (now) => ({
          ...now,
          cards: new Map(
            [line.from, line.to].map((end) => [end, { ...ends.get(end)!, deletedSeq: null }]),
          ),
          lines: new Map([[line.id, old]]),
        }),
      }
    }),
  ]
}

/**
 * The change whose value the field has now. After an undo that is an older one: whoever moved a card twice and took back
 * the second move can take back the first as well.
 */
function lastToSet(sqlite: DatabaseSync, boardId: string, seq: number, field: Field): number {
  let last = seq
  for (;;) {
    const undoes = changeRow(sqlite, boardId, last)?.undoes
    if (undoes == null) return last
    last = beforeOf(sqlite, boardId, undoes).card![field]!
  }
}

/** Who else changed the card since it was added, or connected it, and didn't have that taken back. */
function workedOn(
  { rows, undone }: History,
  id: string,
  added: number,
  maker: Who,
): Who | undefined {
  const other = rows.findLast(
    (row) =>
      row.seq > added &&
      !sameWho({ kind: row.byKind, id: row.byId }, maker) &&
      row.undoes === null &&
      !undone.has(row.seq) &&
      (row.id === id || row.from === id || row.to === id),
  )
  return other && { kind: other.byKind, id: other.byId }
}
