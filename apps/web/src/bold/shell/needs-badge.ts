/** The page says the same words (BoldNeedsYou.tsx) when a read failed. */
const COULDNT_CHECK = 'couldn’t check everything'

/** The needs-you count: what has loaded counts at once; a failed read shows it as "at least" (N+, or !). */
export function needsBadge(count: number, incomplete: boolean): string | null {
  if (count > 0) return `${count > 99 ? '99' : count}${incomplete || count > 99 ? '+' : ''}`
  return incomplete ? '!' : null
}

/** The Needs you button's name says what the count means. */
export function needsName(count: number, incomplete: boolean): string {
  const waiting = count > 0 ? `, ${incomplete ? 'at least ' : ''}${count} waiting` : ''
  return `Needs you${waiting}${incomplete ? `, ${COULDNT_CHECK}` : ''}`
}
