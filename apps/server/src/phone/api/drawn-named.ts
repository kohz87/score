import {
  APP_DRAWN_MAX,
  isWorkspaceName,
  namedKind,
  namedPictures,
  ownWorkspaceName,
  pictureName,
  type AppDrawn,
  type Message,
  type MessagePart,
} from '@score/contract'
import { plainReply } from '../../domain/exchanges/plain-reply.ts'

// Where the pictures, drawings and pages that a reply names stand in its text, as the phone gets it (decision 284). Pure.

export const ELSEWHERE =
  'Score shows only pictures from the agent’s folder, nothing from other addresses.'

type Named = AppDrawn & {
  /** As the agent wrote it, or null: it isn't Score's to show. */
  name: string | null
}

/** What the parts of a finished reply name, numbered over all of them. */
export function namedIn(message: Message): Map<MessagePart, Named[]> {
  const found = new Map<MessagePart, Named[]>()
  const { author, parts, streaming } = message
  if (author.kind !== 'agent' || streaming) return found
  let n = 0
  for (const part of parts) {
    if (part.kind !== 'text' || part.strangers === true) continue
    const named = namedPictures(plainReply(part.text), APP_DRAWN_MAX - n).map(
      ({ from, to, words, written }) => {
        const name = isWorkspaceName(written)
          ? ownWorkspaceName(written, author.agentId)
          : /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(written)
            ? null
            : pictureName(written)
        const kind = namedKind(name ?? pictureName(written))
        return { n: n++, from, to, words, kind, name, ...(name === null ? { why: ELSEWHERE } : {}) }
      },
    )
    if (named.length > 0) found.set(part, named)
  }
  return found
}
/** For the part of a message that goes to the phone. */
export const drawnField = (named: Named[] | undefined): { drawn?: AppDrawn[] } =>
  named
    ? {
        drawn: named.map(({ n, from, to, words, kind, why }) => ({
          n,
          from,
          to,
          words,
          kind,
          ...(why ? { why } : {}),
        })),
      }
    : {}
