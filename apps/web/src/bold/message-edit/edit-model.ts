import type { Message } from '@score/contract'
import { attachmentKey, attachmentsOf, type Attachment } from '../../routes/chat/attachments.ts'
import type { Notice } from '../../routes/chat/composer-types.ts'

// A person's own message being edited where it stands (RT.U1-19), as data: every change is a function from the open edits
// to the next ones, so the rules (one at a time, no text thrown away unasked) can be tested without a screen.

export interface MessageEdit {
  /** The message as it was when Edit was pressed: drawn in its place also when the list no longer holds it. */
  message: Message
  text: string
  attachments: Attachment[]
  /** How tall the message's words were, so the box is never smaller. */
  height: number
  phase: 'open' | 'rewinding' | 'posting'
  /** The question shown at the message: throw the text away, or what the rewind can't do. */
  ask: 'discard' | 'rewind' | null
  /** Closed while its correction was being posted. It comes back if that fails. */
  away: boolean
  /** The message and what followed are hidden already: sending only posts. */
  rewound: boolean
  /** The rewind request whose answer never came: the next try repeats it, so nothing is rewound twice. */
  rewindKey: string | null
  /** A second try of the same correction reuses its key, so it can't be posted twice. */
  post: { signature: string; key: string } | null
  notice: Notice | null
}
/** The edits by message id. */
export type Edits = ReadonlyMap<string, MessageEdit>

/** The person's own words. What they passed on of others stays with the message: the server puts it under the new words. */
export const textOf = (message: Message) =>
  message.parts
    .flatMap((part) => (part.kind === 'text' && !part.strangers ? [part.text] : []))
    .join('\n\n')
export const hasStrangers = (message: Message) =>
  message.parts.some((part) => part.kind === 'text' && part.strangers)

const keysOf = (items: readonly Attachment[]) => items.map(attachmentKey).join('\n')

/** Whether closing it would lose something. Once the message is hidden, the text in the box is all that is left of it. */
export const holdsWork = (edit: MessageEdit) =>
  edit.rewound ||
  edit.rewindKey !== null ||
  edit.text !== textOf(edit.message) ||
  keysOf(edit.attachments) !== keysOf(attachmentsOf(edit.message))

export function changed(edits: Edits, id: string, change: Partial<MessageEdit>): Edits {
  const edit = edits.get(id)
  return edit ? new Map(edits).set(id, { ...edit, ...change }) : edits
}
export function without(edits: Edits, id: string): Edits {
  if (!edits.has(id)) return edits
  const next = new Map(edits)
  next.delete(id)
  return next
}

/** The other edit open in the message's chat. */
export const otherEdit = (edits: Edits, message: Message): MessageEdit | undefined =>
  [...edits.values()].find(
    (edit) =>
      edit.message.roomId === message.roomId && edit.message.id !== message.id && !edit.away,
  )

/** `ask`: another edit holds text, and only the person may throw it away. `busy`: another one is being sent. */
export type Start = 'open' | 'ask' | 'busy'

export function start(edits: Edits, message: Message, height: number): [Edits, Start] {
  if (edits.has(message.id)) return [changed(edits, message.id, { away: false }), 'open']
  const other = otherEdit(edits, message)
  if (other?.phase === 'rewinding') return [edits, 'busy']
  if (other?.phase === 'open' && holdsWork(other)) return [edits, 'ask']
  const rest = !other
    ? edits
    : other.phase === 'posting'
      ? changed(edits, other.message.id, { away: true })
      : without(edits, other.message.id)
  const edit: MessageEdit = {
    message,
    text: textOf(message),
    attachments: attachmentsOf(message),
    height,
    phase: 'open',
    ask: null,
    away: false,
    rewound: false,
    rewindKey: null,
    post: null,
    notice: null,
  }
  return [new Map(rest).set(message.id, edit), 'open']
}

/** While it is being sent the text stays as it was sent. */
const ifOpen = (edits: Edits, id: string, change: (edit: MessageEdit) => Partial<MessageEdit>) => {
  const edit = edits.get(id)
  return edit?.phase === 'open' ? changed(edits, id, change(edit)) : edits
}
export const typed = (edits: Edits, id: string, text: string) =>
  ifOpen(edits, id, () => ({ text, ask: null }))
export const takenOff = (edits: Edits, id: string, key: string) =>
  ifOpen(edits, id, (edit) => ({
    attachments: edit.attachments.filter((item) => attachmentKey(item) !== key),
  }))

/** Cancel, or Escape. A rewind on its way can't be called back; a post goes on without its box. */
export function cancelled(edits: Edits, id: string): Edits {
  const edit = edits.get(id)
  if (!edit || edit.phase === 'rewinding') return edits
  if (edit.phase === 'posting') return changed(edits, id, { away: true })
  return holdsWork(edit) ? changed(edits, id, { ask: 'discard' }) : without(edits, id)
}

/** The chat was left: what holds text or is on its way stays for the return. */
export function left(edits: Edits, roomId: string): Edits {
  const kept = [...edits].filter(
    ([, edit]) => edit.message.roomId !== roomId || edit.phase !== 'open' || holdsWork(edit),
  )
  return kept.length === edits.size ? edits : new Map(kept)
}
