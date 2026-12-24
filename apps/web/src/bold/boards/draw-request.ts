import type { BoardItem, BoardSummary } from '@score/contract'

/**
 * What the bar of a board sends into the chat the board has with that agent: an ordinary message. The id is what the agent's tools take; the
 * name is for the person who reads the chat.
 */
export const drawRequest = ({ id, name }: Pick<BoardSummary, 'id' | 'name'>, text: string) =>
  `On the board '${name}' (\`${id}\`): ${text.trim()}`

/** So many chosen cards are named, each with so many letters; the agent reads the rest on the board. */
export const NAMED = 20
const LETTERS = 80

/** What goes along about the chosen cards: their ids, which the agent's tools take, and how their texts begin. */
export function aboutCards(cards: readonly Pick<BoardItem, 'id' | 'kind' | 'text'>[]): string {
  if (!cards.length) return ''
  const lines = cards.slice(0, NAMED).map(({ id, kind, text }) => {
    const letters = Array.from(text)
    const short = letters.length > LETTERS ? `${letters.slice(0, LETTERS).join('')}…` : text
    return `- \`${id}\` (${kind}): ${JSON.stringify(short)}`
  })
  if (cards.length > NAMED) lines.push(`- and ${cards.length - NAMED} more`)
  return `\n\nThis is about ${cards.length === 1 ? 'this card' : 'these cards'}:\n${lines.join('\n')}`
}
