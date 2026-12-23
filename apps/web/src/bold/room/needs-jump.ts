/** `count`: how many wait in the card's place (one when it isn't named). */
export type JumpCard = { key: string; top: number; bottom: number; count?: number }

export type Jump = {
  /** How many decisions wait in cards that are out of view. */
  count: number
  /** Which way the nearest one lies. */
  direction: 'up' | 'down'
  /** The nearest one: the chip scrolls to it and moves focus there. */
  key: string
}

/**
 * 3.24.0: the cards that are out of view of the scrolling conversation, and the nearest of them. A card cut off at the
 * bottom counts as below (its buttons are out of sight); one cut off at the top counts as in view.
 */
export function jumpTarget(view: { top: number; bottom: number }, cards: JumpCard[]): Jump | null {
  let nearest: { card: JumpCard; distance: number; direction: 'up' | 'down' } | null = null
  let count = 0
  for (const card of cards) {
    const above = card.bottom <= view.top
    const below = card.bottom > view.bottom
    if (!above && !below) continue
    count += card.count ?? 1
    const distance = above ? view.top - card.bottom : Math.max(0, card.top - view.bottom)
    if (!nearest || distance < nearest.distance)
      nearest = { card, distance, direction: above ? 'up' : 'down' }
  }
  return nearest ? { count, direction: nearest.direction, key: nearest.card.key } : null
}

/**
 * Whether a way to `own` (one job's cards) leads to everything that is out of view: no other card is. The jump chip may
 * be hidden only then.
 */
export function coversAll(
  view: { top: number; bottom: number },
  all: JumpCard[],
  own: JumpCard[],
): boolean {
  return (jumpTarget(view, all)?.count ?? 0) <= (jumpTarget(view, own)?.count ?? 0)
}
