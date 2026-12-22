/** The needs-you count on Chats: what has loaded counts at once; a failed read shows it as "at least" (N+, or !). */
export function needsBadge(count: number, incomplete: boolean): string | null {
  if (count > 0) return `${count > 99 ? '99' : count}${incomplete || count > 99 ? '+' : ''}`
  return incomplete ? '!' : null
}

/** The Chats button's name says what the count means. */
export function chatsName(count: number, incomplete: boolean): string {
  if (count > 0) return `Chats, ${incomplete ? 'at least ' : ''}${count} need you`
  return incomplete ? 'Chats, couldn’t check everything that needs you' : 'Chats'
}
