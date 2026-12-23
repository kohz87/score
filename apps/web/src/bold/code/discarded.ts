import { GitChangeSchema, GitDiscardedSchema } from '@score/contract'
import { remember, remembered } from './code-links.ts'

// The way back of what was discarded, kept on this device: the server has the copies for 7 days, but no list of them.

const MOST = 10
const DiscardedSchema = GitDiscardedSchema.shape.undo
  .extend({ path: GitChangeSchema.shape.path })
  .array()
export type Discarded = ReturnType<typeof DiscardedSchema.parse>[number]

/** The newest first. */
export function discardedIn(root: string, now = Date.now()): Discarded[] {
  try {
    const kept = DiscardedSchema.parse(JSON.parse(remembered(`discarded.${root}`) ?? '[]'))
    return kept.filter(({ until }) => Date.parse(until) > now)
  } catch {
    return []
  }
}
export function keepDiscarded(root: string, list: readonly Discarded[]): Discarded[] {
  const kept = list.slice(0, MOST)
  remember(`discarded.${root}`, JSON.stringify(kept))
  return kept
}
