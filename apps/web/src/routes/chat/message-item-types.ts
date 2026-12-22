import type { MessagePart } from '@score/contract'

/** Expand all / Collapse all (PLAN 5.25): a counter, so pressing the same button twice still reaches cards opened by hand. */
export type Expansion = { open: boolean; version: number }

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
