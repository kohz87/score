import { shownActions, type ExchangeAction } from '@score/contract'

// A reply as it leaves for the phone app and for Telegram: without the block by which a coding agent hands work on, which only
// Score's pages show as a line. As there, a block that can't be read stays, since nothing was done with it.

const OPENER = '```score-action'

const ownWords = (action: ExchangeAction): string =>
  'note' in action ? (action.note ?? '') : 'question' in action ? action.question : 'text' in action ? action.text : '' // prettier-ignore

/** While it is `streaming`, not even the first signs of a block are shown, so what is shown only ever grows by what follows. */
export function plainReply(reply: string, streaming = false): string {
  const { before, actions, after } = shownActions(reply, streaming)
  // The phone has the space before the block already, and what it has isn't taken back.
  if (streaming && reply.includes(OPENER)) {
    const had = reply.slice(0, reply.indexOf(OPENER))
    return after && !/(?:^|\n)\s*$/.test(had) ? `${had}\n\n${after}` : had + after
  }
  if (streaming) {
    let begun = OPENER.length - 1
    while (begun > 0 && !reply.endsWith(OPENER.slice(0, begun))) begun -= 1
    return reply.slice(0, reply.length - begun)
  }
  if (actions.length === 0) return before
  const said = [before, after].filter(Boolean).join('\n\n')
  // Nothing but the block: then what it says is all there is to tell.
  return said || actions.map(ownWords).filter(Boolean).join('\n\n')
}

/**
 * What a phone adds to the words it has, for a piece that was written; `text`: all of it, as stored by now. Null: this can't be
 * told from the piece, and the phone reads the message again.
 */
export function plainPiece(text: string, piece: string): string | null {
  // More was written since.
  if (!text.endsWith(piece)) return text.includes(OPENER) ? null : piece
  const had = plainReply(text.slice(0, text.length - piece.length), true)
  return plainReply(text, true).slice(had.length)
}
