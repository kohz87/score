import type { MessagePart } from '@score/contract'

/** A file named in a message: attached to it, or left in the agent's workspace. */
export type FilePart = Extract<MessagePart, { kind: 'document' | 'workspace' }>

/** Where a file opens beside the conversation. Closing the panel gives focus back to the element marked `row`. */
export type PanelLink = {
  /** The address, from the one the person is at. */
  to: (search: string) => string
  row: string
  opened: () => void
}

export type ToolPart = Extract<MessagePart, { kind: 'tool' }>
