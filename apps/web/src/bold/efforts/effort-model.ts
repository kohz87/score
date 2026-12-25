/**
 * Words for the effort per chat (decision 178). The descriptions for `low`, `high` and `max` are the mock-up's
 * (docs/design/bold/mockups/25-effort-*); `medium` and `xhigh` have none there, so theirs are the lead's.
 */
export const EFFORT_HINTS: Record<string, string> = {
  low: 'Quick answers',
  medium: 'Balanced',
  high: 'Thinks longer',
  xhigh: 'Thinks much longer',
  max: 'Thinks longest, costs most',
}

/** The level that gets the amber style (mock-up): the costliest one. */
export const isAmberEffort = (level: string | null) => level === 'max'

/**
 * What the agent's own setting reads as, in words. null is the model's default; undefined means the read did not answer
 * (it failed, the server's 503, or has not come back yet), which reads "unknown" rather than a default that may be wrong.
 */
export const ownEffortLabel = (own: string | null | undefined) =>
  own === undefined ? 'unknown' : (own ?? 'the model’s default')

/** The menu's note when the agent's levels could not be read: the choices that still work are named. */
export const unlistedLevelsNote = (name: string) =>
  `Can’t list the levels ${name}’s model takes right now. Back to its own still works.`

/**
 * What is really sent of the effort an agent has. One that was set for another model is kept for that one, and isn't sent to
 * a model that doesn't take it. While the levels aren't known: what is set.
 */
export const sentEffort = (
  efforts: { levels: readonly string[] } | undefined,
  kept: string | null,
): string | null => (kept && efforts && !efforts.levels.includes(kept) ? null : kept)

/** Beside an effort that isn't sent. */
export const keptEffortNote = (kept: string) =>
  `“${kept}” is kept, but not sent: this model doesn’t take it.`

/**
 * Whether the choice of an effort has a place: not where the model is known to have none. One that is set already stays in
 * sight, so it can be taken away; so does a read that failed, whose menu says so.
 */
export const hasEffort = (
  efforts: { levels: readonly string[] } | undefined,
  set: string | null | undefined = null,
): boolean => Boolean(set) || efforts === undefined || efforts.levels.length > 0
