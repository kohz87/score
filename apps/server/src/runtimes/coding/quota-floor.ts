import type { CodingQuota, CodingQuotaWindow } from '@score/contract'

// The quota guard's one rule (PLAN 8.6, decision 91): is a coding agent's latest reading below the floor?
// Missing, unknown or expired readings never count as below, so the guard can't block on data it doesn't have.

export interface BelowFloor {
  window: CodingQuotaWindow['name']
  /** Whole percent still available in that window (0–100). */
  leftPercent: number
  /** When the window resets; always in the future (a window whose reset has passed counts as reset). */
  resetsAt: string
}

/**
 * The window of the latest reading that is below `floor` percent left, or null. `floor` 0 is off. Only windows with a known
 * share and a reset time still ahead count. When several windows are low, the one with the least left is returned.
 */
export function belowFloor(
  quota: CodingQuota | null | undefined,
  floor: number,
  now: Date | number,
): BelowFloor | null {
  if (!quota || !(floor > 0)) return null
  const nowMs = typeof now === 'number' ? now : now.getTime()
  let worst: BelowFloor | null = null
  for (const window of quota.windows) {
    if (window.usedPercent === null || window.resetsAt === null) continue
    if (Date.parse(window.resetsAt) <= nowMs) continue
    const left = 100 - window.usedPercent
    if (left >= floor) continue
    if (worst === null || left < worst.leftPercent)
      worst = {
        window: window.name,
        leftPercent: Math.max(0, Math.round(left * 10) / 10),
        resetsAt: window.resetsAt,
      }
  }
  return worst
}
