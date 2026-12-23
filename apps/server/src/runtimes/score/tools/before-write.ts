import type { Allowed } from './allowed.ts'

// What the file tools tell before they write (RT.U4-12), so that a person can undo a run. Who keeps it is not the runtime's
// business, and the runtime never gets it back.

export type Writer = Pick<Allowed, 'runId' | 'agentId' | 'place'>

export interface PlannedWrite {
  /** As in a write request: the hash of the file that is there, null for none. */
  expect: string | null
  /** The file that is there. Only looked at when `needsText` said so. */
  before: { content: Buffer; mode: number } | null
  text: string
}

export interface NotedWrite {
  /** It was written. */
  done(): Promise<void>
  /** Nothing was written, and that is certain. Whoever doesn't know calls neither. */
  nothing(): Promise<void>
}

export interface BeforeWrites {
  /** Whether this would be the run's first change of the file, so that the text before it is wanted. */
  needsText(by: Writer, path: string): boolean
  /** On the disk before it answers. When it fails nothing may be written: the next note would take a later text for the first. */
  note(by: Writer, path: string, write: PlannedWrite): Promise<NotedWrite>
}
