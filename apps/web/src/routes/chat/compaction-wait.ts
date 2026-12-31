import type { SessionContextState } from './room-actions.ts'

/** A compaction that this page asked for: its number, and when the server took it (`nextMoment`). */
export interface Asked {
  id: string
  at: number
}
/** Sent, and the server hasn't said yet under which number. */
export const SENT: Asked = { id: '', at: Infinity }

/**
 * Whether the page still waits for what came of it. An answer ends that, and so does a read made after the server took it that knows
 * of no compaction: Score was closed in the middle, and no answer will come (`lost`).
 */
export function waitOf(
  asked: Asked | null,
  answered: ReadonlySet<string>,
  data: SessionContextState | undefined,
): 'waits' | 'lost' | null {
  if (asked === null || answered.has(asked.id)) return null
  return data && data.began > asked.at && data.context.now !== 'compacting' ? 'lost' : 'waits'
}

export const LOST =
  'Score was interrupted, so this chat may not have been summed up. You can try again.'
