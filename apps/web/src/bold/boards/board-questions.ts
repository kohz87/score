import type { BoardAuthor, BoardNewItem } from '@score/contract'
import type { BoardCopy } from './board-copy.ts'

// What a card asks when a typed text can't simply be saved (RT.U2-4). The text stays until the person has chosen.

interface Asks {
  id: string
  /** What the person typed. */
  mine: string
  /** The card as it was when they began. */
  card: BoardNewItem
}
/** Somebody else set the text meanwhile; `by` is null when it isn't known who. */
export type Conflict = Asks & {
  kind: 'conflict'
  theirs: string
  rev: number
  by: BoardAuthor | null
}
/** Somebody deleted the card meanwhile. */
export type Gone = Asks & { kind: 'gone'; by: BoardAuthor | null }
/** The server took neither the card nor its text, and says why. */
export type Refused = Asks & { kind: 'refused'; reason: string }
export type Question = Conflict | Gone | Refused

/** The question as the board is now; null when the board has the person's text. `by` made the last change of the card. */
export function refreshed(
  question: Question,
  { items }: Pick<BoardCopy, 'items'>,
  by: BoardAuthor | null,
): Question | null {
  const { id, mine, card } = question
  const now = items.get(id)
  if (question.kind === 'refused') return question
  if (!now) return question.kind === 'gone' ? question : { kind: 'gone', id, mine, card, by }
  if (now.text === mine) return null
  if (question.kind === 'conflict' && now.textRev <= question.rev) return question
  return { kind: 'conflict', id, mine, card, theirs: now.text, rev: now.textRev, by }
}

const who = (by: BoardAuthor | null) => (by?.kind === 'person' ? 'You' : (by?.name ?? 'Somebody'))

/** The words of a question and of its two answers. */
export function wordsOf(question: Question): { title: string; mine: string; theirs: string } {
  switch (question.kind) {
    case 'conflict':
      return {
        title: `${who(question.by)} changed this meanwhile`,
        ...{ mine: 'Keep mine', theirs: 'Keep theirs' },
      }
    case 'gone':
      return {
        title: `${who(question.by)} deleted this card. Put it back with your text?`,
        ...{ mine: 'Put it back', theirs: 'Leave it' },
      }
    case 'refused':
      return { title: question.reason, mine: 'Try again', theirs: 'Throw it away' }
  }
}
