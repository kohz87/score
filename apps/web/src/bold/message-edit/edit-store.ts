import type { Message } from '@score/contract'
import { useSyncExternalStore } from 'react'
import type { Notice } from '../../routes/chat/composer-types.ts'
import * as model from './edit-model.ts'
import type { Edits, MessageEdit, Start } from './edit-model.ts'

// The open edits, outside React: a message leaves the screen (a refresh, an older version, another chat) and its text stays.

interface State {
  edits: Edits
  /** The messages being edited, by chat. The same list until one opens or closes, so typing redraws only the box. */
  messages: ReadonlyMap<string, readonly Message[]>
  /** What the server said about a correction, by the id of the new message. */
  said: { messageId: string; notice: Notice } | null
  /** Who takes the focus next: the box, or the message's Edit button once the box is gone. */
  focus: { id: string; on: 'box' | 'button' } | null
}
const EMPTY: State = { edits: new Map(), messages: new Map(), said: null, focus: null }
const NONE: readonly Message[] = []
let state = EMPTY
const listeners = new Set<() => void>()

function messagesOf(edits: Edits): State['messages'] {
  const open = [...edits.values()].filter((edit) => !edit.away).map((edit) => edit.message)
  const before = [...state.messages.values()].flat()
  if (open.length === before.length && open.every((message) => before.includes(message)))
    return state.messages
  const next = new Map<string, Message[]>()
  for (const message of open)
    next.set(message.roomId, [...(next.get(message.roomId) ?? []), message])
  return next
}
function set(next: Partial<State>) {
  state = {
    ...state,
    ...next,
    messages: next.edits ? messagesOf(next.edits) : state.messages,
  }
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const editOf = (id: string): MessageEdit | undefined => state.edits.get(id)
export const otherEditOf = (message: Message) => model.otherEdit(state.edits, message)
export const changeEdit = (id: string, change: Partial<MessageEdit>) =>
  set({ edits: model.changed(state.edits, id, change) })

export function startEdit(message: Message, height = 0): Start {
  const [edits, answer] = model.start(state.edits, message, height)
  if (answer === 'open') set({ edits, said: null, focus: { id: message.id, on: 'box' } })
  return answer
}
/** The person agreed to throw the other edit's text away. Should there be a second one, that is asked about too. */
export function startInstead(message: Message, height: number): Start {
  const other = otherEditOf(message)
  if (other?.phase === 'open') set({ edits: model.without(state.edits, other.message.id) })
  return startEdit(message, height)
}
export const typeEdit = (id: string, text: string) =>
  set({ edits: model.typed(state.edits, id, text) })
export const takeOff = (id: string, key: string) =>
  set({ edits: model.takenOff(state.edits, id, key) })
export function cancelEdit(id: string): void {
  const edits = model.cancelled(state.edits, id)
  const gone = !edits.has(id) || edits.get(id)?.away
  set({ edits, ...(gone ? { focus: { id, on: 'button' } } : {}) })
}
export const throwAway = (id: string) =>
  set({ edits: model.without(state.edits, id), focus: { id, on: 'button' } })
export function keepEditing(id: string): void {
  changeEdit(id, { ask: null })
  set({ focus: { id, on: 'box' } })
}
export const leaveRoom = (roomId: string) => {
  const edits = model.left(state.edits, roomId)
  if (edits !== state.edits || state.said) set({ edits, said: null })
}
/** The correction is in the chat as `messageId`. `focused`: the person was still in the box. */
export function editSent(id: string, messageId: string, focused: boolean, notice: Notice | null) {
  set({
    edits: model.without(state.edits, id),
    ...(notice ? { said: { messageId, notice } } : {}),
    ...(focused ? { focus: { id: messageId, on: 'button' as const } } : {}),
  })
}
/** Whoever was asked to take the focus has it. */
export const focusTaken = () => {
  if (state.focus) set({ focus: null })
}
/** Test hook. */
export const resetEdits = () => {
  state = EMPTY
  for (const listener of listeners) listener()
}

export const useEdit = (id: string) => useSyncExternalStore(subscribe, () => state.edits.get(id))
export const useIsEditing = (id: string) =>
  useSyncExternalStore(subscribe, () => state.edits.get(id)?.away === false)
export const useWantsFocus = (id: string, on: 'box' | 'button') =>
  useSyncExternalStore(subscribe, () => state.focus?.id === id && state.focus.on === on)
export const useEditSaid = (id: string) =>
  useSyncExternalStore(subscribe, () => (state.said?.messageId === id ? state.said.notice : null))
/** The messages being edited in a chat. */
export const useEditedMessages = (roomId: string) =>
  useSyncExternalStore(subscribe, () => state.messages.get(roomId) ?? NONE)
