/** The needs-you count: what has loaded counts at once; a failed read shows it as "at least" (N+, or !). */
export function needsBadge(count: number, incomplete: boolean): string | null {
  if (count > 0) return `${count > 99 ? '99' : count}${incomplete || count > 99 ? '+' : ''}`
  return incomplete ? '!' : null
}

/** The Needs you button's name says what the count means. */
export function needsName(count: number, incomplete: boolean): string {
  if (count > 0) return `Needs you, ${incomplete ? 'at least ' : ''}${count} waiting`
  return incomplete ? 'Needs you, couldn’t check everything' : 'Needs you'
}
