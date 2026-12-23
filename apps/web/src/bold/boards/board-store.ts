import {
  BoardAuthorSchema,
  BoardChangeIdSchema,
  BoardChangeRequestSchema,
  BoardNewItemSchema,
  BoardSeqSchema,
  BoardTextSchema,
} from '@score/contract'
import type { BoardModel, Draft, Waiting } from './board-model.ts'
import type { Question } from './board-questions.ts'

// What of a board isn't on the server yet, kept in this tab until it is: a page that was left or loaded anew goes on with it.
// Sending a change again is harmless, for its id gets the first answer. What is read is checked with the contract's schemas;
// a part that doesn't fit is left out, and the others stay.

export type Kept = Pick<BoardModel, 'waiting' | 'questions' | 'draft'>
export type BoardStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const keyOf = (boardId: string) => `score.board.${boardId}`

type Fields = Record<string, unknown>
const fieldsOf = (value: unknown): Fields =>
  typeof value === 'object' && value !== null ? (value as Fields) : {}
/** One part of a list, or none when a schema refuses it. */
const each = <T>(list: unknown, read: (fields: Fields) => T): T[] =>
  Array.isArray(list)
    ? list.flatMap((one) => {
        try {
          return [read(fieldsOf(one))]
        } catch {
          return []
        }
      })
    : []

const waiting = ({ changeId, change, after, card, typed, sent, behind, seq }: Fields): Waiting => ({
  ...BoardChangeRequestSchema.parse({ changeId, change }),
  after: BoardChangeIdSchema.optional().parse(after),
  card: BoardNewItemSchema.optional().parse(card),
  typed: typed === true,
  sent: sent === true,
  behind: BoardChangeIdSchema.array().optional().parse(behind),
  seq: BoardSeqSchema.optional().parse(seq),
})

const question = ({ kind, id, mine, card, theirs, rev, by, reason }: Fields): Question => {
  const asks = {
    id: BoardNewItemSchema.shape.id.parse(id),
    mine: BoardTextSchema.parse(mine),
    card: BoardNewItemSchema.parse(card),
  }
  if (kind === 'refused') return { ...asks, kind, reason: String(reason) }
  const who = BoardAuthorSchema.nullable().parse(by)
  if (kind === 'gone') return { ...asks, kind, by: who }
  return {
    ...{ ...asks, kind: 'conflict', by: who },
    ...{ theirs: BoardTextSchema.parse(theirs), rev: BoardSeqSchema.parse(rev) },
  }
}

const draft = ({ id, text, before, baseRev, after, card }: Fields): Draft => ({
  id: BoardNewItemSchema.shape.id.parse(id),
  text: BoardTextSchema.parse(text),
  before: BoardTextSchema.parse(before),
  baseRev: BoardSeqSchema.parse(baseRev),
  after: BoardChangeIdSchema.optional().parse(after),
  card: BoardNewItemSchema.parse(card),
})

export function readKept(storage: BoardStorage | null, boardId: string): Kept | undefined {
  try {
    const text = storage?.getItem(keyOf(boardId))
    if (!text) return undefined
    const kept = fieldsOf(JSON.parse(text))
    return {
      waiting: each(kept.waiting, waiting),
      questions: each(kept.questions, question),
      draft: each([kept.draft], draft)[0] ?? null,
    }
  } catch {
    return undefined
  }
}

export function keep(
  storage: BoardStorage | null,
  boardId: string,
  { waiting, questions, draft }: Kept,
): void {
  try {
    if (waiting.length || questions.length || draft)
      storage?.setItem(keyOf(boardId), JSON.stringify({ waiting, questions, draft }))
    else storage?.removeItem(keyOf(boardId))
  } catch {
    // A full or forbidden store: the texts are still on the screen and on their way.
  }
}

export const tabStorage = (): BoardStorage | null => {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
