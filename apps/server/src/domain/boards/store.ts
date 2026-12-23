import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  BOARD_CHANGES_PER_PAGE,
  BOARD_CHANGES_PER_REQUEST,
  boardLayerOf,
  type Board,
  type BoardChange,
  type BoardChangeRequest,
  type BoardChangeResult,
  type BoardChanges,
  type BoardSummary,
  type StoredBoardChange,
} from '@score/contract'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { applyChange, type Applied, type Back, type BoardState, type Who } from './apply.ts'
import { nameOf } from './names.ts'
import { pictureProblem } from './pictures.ts'
import { keepAnswer, keptAnswer } from './receipts.ts'
import {
  BeforeSchema,
  CARD_COLUMNS,
  cardOf,
  ChangeRowSchema,
  LINE_COLUMNS,
  lineOf,
  type ChangeRow,
} from './rows.ts'

// The only SQL on the four tables of boards. Everything that writes is called inside one transaction of `hub/ingest.ts`,
// so the events leave in the order of the numbers.

export const BOARDS_MAX = 100

const BoardRow = z.object({ id: z.string(), name: z.string(), seq: z.number() })
const CountRow = z.object({ n: z.number() })

/** The board's row; one that was deleted isn't there any more. */
export function boardRow(sqlite: DatabaseSync, boardId: string): z.infer<typeof BoardRow> {
  const row = sqlite
    .prepare('SELECT id, name, seq FROM boards WHERE id = ? AND deleted_at IS NULL')
    .get(boardId)
  if (row === undefined) throw new HttpError(404, 'not_found', 'Couldn’t find that board.')
  return BoardRow.parse(row)
}

const count = (sqlite: DatabaseSync, sql: string, ...values: string[]) =>
  CountRow.parse(sqlite.prepare(sql).get(...values)).n

export function listBoards(sqlite: DatabaseSync): BoardSummary[] {
  return z.array(BoardRow.extend({ items: z.number() })).parse(
    sqlite
      .prepare(
        `SELECT id, name, seq, (SELECT COUNT(*) FROM board_items i WHERE i.board_id = b.id AND i.deleted_seq IS NULL) AS items
         FROM boards b WHERE deleted_at IS NULL ORDER BY created_at, id`,
      )
      .all(),
  )
}

export function summaryOf(sqlite: DatabaseSync, boardId: string): BoardSummary {
  return { ...boardRow(sqlite, boardId), items: countsOf(sqlite, boardId).cards }
}

/** The whole board as the contract has it. */
export function readBoard(sqlite: DatabaseSync, boardId: string): Board {
  const row = boardRow(sqlite, boardId)
  const named = nameOf(sqlite)
  const standing = 'WHERE board_id = ? AND deleted_seq IS NULL'
  return {
    ...row,
    items: sqlite
      .prepare(`SELECT ${CARD_COLUMNS} FROM board_items ${standing}`)
      .all(boardId)
      .map((stored) => {
        const { id, kind, x, y, w, h, colour, text, image, textSeq, layer, within, by } =
          cardOf(stored)
        return {
          ...{ id, kind, x, y, w, h, colour, text, textRev: textSeq, layer },
          ...{ ...(image && { image }), ...(within && { within }), by: named(by) },
        }
      }),
    links: sqlite
      .prepare(`SELECT ${LINE_COLUMNS} FROM board_links ${standing}`)
      .all(boardId)
      .map((stored) => {
        const { id, from, to, by } = lineOf(stored)
        return { id, from, to, by: named(by) }
      }),
  }
}

export function makeBoard(sqlite: DatabaseSync, name: string, now: string): BoardSummary {
  if (count(sqlite, 'SELECT COUNT(*) AS n FROM boards WHERE deleted_at IS NULL') >= BOARDS_MAX)
    throw new HttpError(
      409,
      'conflict',
      `There are ${BOARDS_MAX} boards already. Delete one first.`,
    )
  const id = randomUUID()
  sqlite
    .prepare('INSERT INTO boards (id, name, seq, created_at) VALUES (?, ?, 0, ?)')
    .run(id, name, now)
  return { id, name, seq: 0, items: 0 }
}

export function renameBoard(sqlite: DatabaseSync, boardId: string, name: string): BoardSummary {
  boardRow(sqlite, boardId)
  sqlite.prepare('UPDATE boards SET name = ? WHERE id = ?').run(name, boardId)
  return summaryOf(sqlite, boardId)
}

/** Gives the board's name, for those who have it open. `tidy.ts` takes the rows away later. */
export function deleteBoard(sqlite: DatabaseSync, boardId: string, now: string): string {
  const { name } = boardRow(sqlite, boardId)
  sqlite.prepare('UPDATE boards SET deleted_at = ? WHERE id = ?').run(now, boardId)
  return name
}

/** Takes away for good every board that was deleted at that time or before, with all its changes. */
export function forgetBoards(sqlite: DatabaseSync, until: string): number {
  const old = 'SELECT id FROM boards WHERE deleted_at <= ?'
  for (const table of ['board_changes', 'board_links', 'board_items'])
    sqlite.prepare(`DELETE FROM ${table} WHERE board_id IN (${old})`).run(until)
  return Number(sqlite.prepare('DELETE FROM boards WHERE deleted_at <= ?').run(until).changes)
}

// The history

const CHANGE_COLUMNS = `seq, change_id AS changeId, change, undoes, by_kind AS byKind, by_id AS byId, run_id AS runId, at,
  CASE WHEN json_extract(change, '$.type') IN ('add', 'layer') THEN json_extract(before, '$.within') END AS within`

export function changeRow(
  sqlite: DatabaseSync,
  boardId: string,
  seq: number,
): ChangeRow | undefined {
  const row = sqlite
    .prepare(`SELECT ${CHANGE_COLUMNS} FROM board_changes WHERE board_id = ? AND seq = ?`)
    .get(boardId, seq)
  return row === undefined ? undefined : ChangeRowSchema.parse(row)
}

export function beforeOf(sqlite: DatabaseSync, boardId: string, seq: number) {
  const row = sqlite
    .prepare('SELECT before FROM board_changes WHERE board_id = ? AND seq = ?')
    .get(boardId, seq)
  return BeforeSchema.parse(row?.['before'] ?? '{}')
}

/** What an undo asks of the history from a number on, without the texts. */
export function outlineSince(sqlite: DatabaseSync, boardId: string, seq: number) {
  return z
    .array(
      z.object({
        ...{ seq: z.number(), undoes: z.number().nullable(), runId: z.string().nullable() },
        ...{ byKind: z.enum(['person', 'agent']), byId: z.string() },
        /** The cards it names: itself, or the two ends. */
        ...{ id: z.string().nullable(), from: z.string().nullable(), to: z.string().nullable() },
      }),
    )
    .parse(
      sqlite
        .prepare(
          `SELECT seq, undoes, run_id AS runId, by_kind AS byKind, by_id AS byId,
             json_extract(change, '$.id') AS id, json_extract(change, '$.from') AS "from", json_extract(change, '$.to') AS "to"
           FROM board_changes WHERE board_id = ? AND seq >= ? ORDER BY seq`,
        )
        .all(boardId, seq),
    )
}

/** The number at which a run began to draw on this board; undefined when it never did. */
export function firstOfRun(sqlite: DatabaseSync, boardId: string, runId: string) {
  const row = sqlite
    .prepare('SELECT MIN(seq) AS n FROM board_changes WHERE run_id = ? AND board_id = ?')
    .get(runId, boardId)
  return z.object({ n: z.number().nullable() }).parse(row).n ?? undefined
}

/** The numbers an undo with this id took back; undefined when the board doesn't know the id. */
export function takenBackBy(sqlite: DatabaseSync, boardId: string, changeId: string) {
  // The first change of an undo has the id itself, the others `.2`, `.3` and so on; "/" comes right after "." in the order.
  const rows = sqlite
    .prepare(
      `SELECT undoes FROM board_changes WHERE board_id = ?1 AND (change_id = ?2 OR (change_id > ?2 || '.' AND change_id < ?2 || '/'))
       ORDER BY seq`,
    )
    .all(boardId, changeId)
  if (rows.length === 0) return undefined
  const undone = z.array(z.object({ undoes: z.number().nullable() })).parse(rows)
  return [...new Set(undone.map(({ undoes }) => undoes))]
}

/** The changes after a number, as everybody is told of them. */
function storedSince(sqlite: DatabaseSync, boardId: string, since: number): StoredBoardChange[] {
  const named = nameOf(sqlite)
  // The changes of one undo all name the same change, whose `before` may hold thousands of connections.
  const befores = new Map<number, ReturnType<typeof beforeOf>>()
  const taken = (seq: number) => {
    const known = befores.get(seq) ?? beforeOf(sqlite, boardId, seq)
    befores.set(seq, known)
    return known
  }
  return z
    .array(ChangeRowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT ${CHANGE_COLUMNS} FROM board_changes WHERE board_id = ? AND seq > ? ORDER BY seq`,
        )
        .all(boardId, since),
    )
    .map(({ seq, changeId, change, undoes, byKind, byId, runId, at, within }) => {
      const old = undoes === null ? undefined : taken(undoes)
      const owner =
        change.type === 'add'
          ? old?.card?.by
          : change.type === 'connect'
            ? old?.lines?.find(({ id }) => id === change.id)?.by
            : undefined
      const given = boardLayerOf(change, seq)
      const layer = given === null ? null : (old?.card?.layer ?? given)
      return {
        ...{ boardId, seq, changeId, change, by: named({ kind: byKind, id: byId }) },
        ...{ owner: owner ? named(owner) : null, layer, runId, at, undoes },
        ...(within && { within }),
      }
    })
}

export function changesSince(sqlite: DatabaseSync, boardId: string, since: number): BoardChanges {
  const { seq } = boardRow(sqlite, boardId)
  const reset = since > seq || seq - since > BOARD_CHANGES_PER_PAGE
  return { seq, reset, changes: reset ? [] : storedSince(sqlite, boardId, since) }
}

/** `board.changed` for everything after a number. */
export function changedSince(
  sqlite: DatabaseSync,
  boardId: string,
  since: number,
): DomainEventDraft[] {
  const changes = storedSince(sqlite, boardId, since)
  return Array.from(
    { length: Math.ceil(changes.length / BOARD_CHANGES_PER_REQUEST) },
    (_, part) => ({
      type: 'board.changed' as const,
      data: {
        boardId,
        changes: changes.slice(
          part * BOARD_CHANGES_PER_REQUEST,
          (part + 1) * BOARD_CHANGES_PER_REQUEST,
        ),
      },
    }),
  )
}

// Changing

function countsOf(sqlite: DatabaseSync, boardId: string): BoardState['count'] {
  const standing = 'WHERE board_id = ? AND deleted_seq IS NULL'
  return {
    cards: count(sqlite, `SELECT COUNT(*) AS n FROM board_items ${standing}`, boardId),
    lines: count(sqlite, `SELECT COUNT(*) AS n FROM board_links ${standing}`, boardId),
  }
}

/** The board without a card or connection: its number and how much stands on it. */
export function openBoard(sqlite: DatabaseSync, boardId: string): BoardState {
  const { seq } = boardRow(sqlite, boardId)
  return { seq, cards: new Map(), lines: new Map(), count: countsOf(sqlite, boardId) }
}

/** With the cards and connections that the change can touch, and no others. */
export function withPart(
  sqlite: DatabaseSync,
  boardId: string,
  board: BoardState,
  change: BoardChange,
): BoardState {
  const cards = (where: string, ...values: (string | number)[]) =>
    new Map(
      sqlite
        .prepare(
          `SELECT ${CARD_COLUMNS},
             (SELECT c.by_kind FROM board_changes c WHERE c.board_id = board_items.board_id AND c.seq = board_items.text_seq) AS textByKind,
             (SELECT c.by_id FROM board_changes c WHERE c.board_id = board_items.board_id AND c.seq = board_items.text_seq) AS textById
           FROM board_items WHERE board_id = ? AND ${where}`,
        )
        .all(boardId, ...values)
        .map((row) => [String(row['id']), cardOf(row)]),
    )
  const lines = (where: string, ...values: string[]) =>
    new Map(
      sqlite
        .prepare(`SELECT ${LINE_COLUMNS} FROM board_links WHERE board_id = ? AND ${where}`)
        .all(boardId, ...values)
        .map((row) => [String(row['id']), lineOf(row)]),
    )
  const part = { ...board, cards: new Map(), lines: new Map() }
  switch (change.type) {
    case 'add': {
      const { id, kind, x, y, w, h } = change.item
      if (kind !== 'frame') return { ...part, cards: cards('id = ?', id) }
      // The frames around it too: the innermost says where it lies.
      const around = `(id = ? OR (deleted_seq IS NULL AND kind = 'frame' AND x <= ? AND y <= ? AND x + w >= ? AND y + h >= ?))`
      return { ...part, cards: cards(around, id, x, y, x + w, y + h) }
    }
    case 'move':
    case 'size':
    case 'text':
    case 'layer':
      return { ...part, cards: cards('id = ?', change.id) }
    case 'delete':
      return {
        ...part,
        cards: cards('id = ?', change.id),
        lines: lines('deleted_seq IS NULL AND (from_id = ? OR to_id = ?)', change.id, change.id),
      }
    case 'connect': {
      const same = lines(
        '(id = ? OR (deleted_seq IS NULL AND from_id = ? AND to_id = ?))',
        ...[change.id, change.from, change.to],
      )
      // Only a second connection of the same two cards asks for the number of the first.
      for (const [id, line] of same)
        if (line.deletedSeq === null)
          same.set(id, { ...line, seq: connectedAt(sqlite, boardId, id) })
      return { ...part, cards: cards('id IN (?, ?)', change.from, change.to), lines: same }
    }
    case 'disconnect':
      return { ...part, lines: lines('id = ?', change.id) }
  }
}

/** The number of the change that put the connection there. Rarely asked, so it is read from the history. */
function connectedAt(sqlite: DatabaseSync, boardId: string, lineId: string): number {
  return count(
    sqlite,
    `SELECT MAX(seq) AS n FROM board_changes WHERE board_id = ? AND instr(change, ?) > 0
       AND json_extract(change, '$.type') = 'connect' AND json_extract(change, '$.id') = ?`,
    ...[boardId, lineId, lineId],
  )
}

export interface Stamp {
  changeId: string
  by: Who
  runId: string | null
  now: string
  undoes?: number
}

/** One change on a board whose part is loaded: the next number, its row, and what follows from it. */
export function writeChange(
  sqlite: DatabaseSync,
  boardId: string,
  board: BoardState,
  change: BoardChange,
  { changeId, by, runId, now, undoes }: Stamp,
  back?: Back,
): Applied {
  const applied = applyChange(board, change, by, back)
  const next = applied.board
  if (next === board) return applied
  sqlite
    .prepare(
      `INSERT INTO board_changes (board_id, seq, change_id, change, before, undoes, by_kind, by_id, run_id, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[boardId, next.seq, changeId, JSON.stringify(change)],
      applied.before && JSON.stringify(applied.before),
      undoes ?? null,
      ...[by.kind, by.id, runId, now],
    )
  const card = sqlite.prepare(
    `INSERT INTO board_items (board_id, id, kind, x, y, w, h, colour, text, pos_seq, text_seq, layer, layer_seq, by_kind, by_id, deleted_seq,
       media_id, image_w, image_h, size_seq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (board_id, id) DO UPDATE SET x = excluded.x, y = excluded.y, w = excluded.w, h = excluded.h, size_seq = excluded.size_seq, text = excluded.text, pos_seq = excluded.pos_seq,
       text_seq = excluded.text_seq, layer = excluded.layer, layer_seq = excluded.layer_seq, deleted_seq = excluded.deleted_seq`,
  )
  for (const [id, now] of next.cards)
    if (now !== board.cards.get(id))
      card.run(
        ...[boardId, id, now.kind, now.x, now.y, now.w, now.h, now.colour, now.text],
        ...[now.posSeq, now.textSeq, now.layer, now.layerSeq, now.by.kind, now.by.id],
        ...[now.deletedSeq, now.image?.mediaId ?? null, now.image?.w ?? null],
        ...[now.image?.h ?? null, now.sizeSeq ?? null],
      )
  const line = sqlite.prepare(
    `INSERT INTO board_links (board_id, id, from_id, to_id, by_kind, by_id, deleted_seq) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (board_id, id) DO UPDATE SET deleted_seq = excluded.deleted_seq`,
  )
  for (const [id, now] of next.lines)
    if (now !== board.lines.get(id))
      line.run(boardId, id, now.from, now.to, now.by.kind, now.by.id, now.deletedSeq)
  sqlite.prepare('UPDATE boards SET seq = ? WHERE id = ?').run(next.seq, boardId)
  return applied
}

/** Each change by itself, in turn; one that can't be done stops none of the others. */
export function changeBoard(
  sqlite: DatabaseSync,
  boardId: string,
  requests: readonly BoardChangeRequest[],
  by: Who,
  runId: string | null,
  now: string,
): { seq: number; results: BoardChangeResult[]; drafts: DomainEventDraft[] } {
  let board = openBoard(sqlite, boardId)
  const since = board.seq
  const named = nameOf(sqlite)
  const results = requests.map(({ changeId, change }): BoardChangeResult => {
    const row = sqlite
      .prepare('SELECT seq AS n FROM board_changes WHERE board_id = ? AND change_id = ?')
      .get(boardId, changeId)
    if (row !== undefined) return { status: 'applied', seq: CountRow.parse(row).n }
    const kept = keptAnswer.change(sqlite, boardId, changeId)
    if (kept) return kept
    const problem = pictureProblem(sqlite, change, by)
    if (problem) {
      const refused = { status: 'refused', reason: problem } as const
      keepAnswer(sqlite, 'changes', boardId, changeId, refused, now)
      return refused
    }
    const part = withPart(sqlite, boardId, board, change)
    const { board: next, result } = writeChange(sqlite, boardId, part, change, {
      ...{ changeId, by, runId, now },
    })
    board = next
    const answer = result.status === 'conflict' ? { ...result, by: named(result.by) } : result
    // One that was applied is in the history; of any other nothing else would be left to answer with.
    if (next === part) keepAnswer(sqlite, 'changes', boardId, changeId, answer, now)
    return answer
  })
  return { seq: board.seq, results, drafts: changedSince(sqlite, boardId, since) }
}
