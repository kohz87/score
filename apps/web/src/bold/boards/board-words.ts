import type { BoardItem, BoardItemKind, BoardLink } from '@score/contract'

// What a screen reader hears of a board (RT.U2-5). Pure.

const KIND: Record<BoardItemKind, string> = {
  ...{ sticky: 'Sticky', box: 'Box', frame: 'Frame', image: 'Image' },
}
const LONGEST = 120
/** Of its connections; the rest are counted. */
const NAMED = 5

/** A text in one line, cut when it is long. */
function short(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (!line) return 'without text'
  const letters = Array.from(line.slice(0, LONGEST * 2))
  return letters.length > LONGEST ? `${letters.slice(0, LONGEST).join('')}…` : line
}

type Known = { links: readonly BoardLink[]; byId: ReadonlyMap<string, BoardItem> }

/** "Sticky, Launch on Friday, by builder, connected to Upgrade page", for every card. */
export function cardWords({ links, byId }: Known): (item: BoardItem) => string {
  const ends = new Map<string, { to: string[]; from: string[] }>()
  const of = (id: string) => {
    const known = ends.get(id) ?? { to: [], from: [] }
    ends.set(id, known)
    return known
  }
  for (const { from, to } of links) {
    of(from).to.push(to)
    of(to).from.push(from)
  }
  const names = (words: string, ids: readonly string[] = []) => {
    if (!ids.length) return []
    const more = ids.length - NAMED
    const named = ids.slice(0, NAMED).map((id) => short(byId.get(id)?.text ?? ''))
    return [`${words} ${named.join(' and ')}${more > 0 ? ` and ${more} more` : ''}`]
  }
  return ({ id, kind, text, by }) =>
    [
      ...[KIND[kind], short(text), `by ${by.kind === 'person' ? 'you' : by.name}`],
      ...names('connected to', ends.get(id)?.to),
      ...names('connected from', ends.get(id)?.from),
    ].join(', ')
}

/** After a card was made larger or smaller. */
export const sizeWords = ({ w, h }: { w: number; h: number }): string =>
  `Now ${w} wide and ${h} high.`

const textOf = ({ byId }: Known, id: string) => short(byId.get(id)?.text ?? '')
export const linkWords = ({ from, to }: BoardLink, known: Known): string =>
  `Connection from ${textOf(known, from)} to ${textOf(known, to)}`
export const joinedWords = (known: Known, from: string, to: string): string =>
  `Connected ${textOf(known, from)} to ${textOf(known, to)}`

export const KEYS_HELP =
  'Tab goes to the next card, arrows move what is chosen, Enter edits its text, Delete deletes it. Period makes the card wider, comma narrower, T higher and Shift T lower; an image keeps its proportions. Space keeps a card chosen while Tab goes on. C connects it with another card. S, B and F make a sticky, a box or a frame, I adds images. Control C, X, V and D copy, cut, paste and duplicate. Control Z undoes. Shift F10 opens the menu of the card. Escape, then Tab, leaves the board. Question mark lists the keys.'
