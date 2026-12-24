// What a held card does to the page (use-card-lift.ts): a copy of it under the pointer, and scrolling near an edge.

/**
 * A copy that follows the pointer outside every scroller, which would cut it off. Not for screen readers, and nothing in it
 * can be pressed; the card itself stays in its place until it is let go.
 */
export function liftedCopy(card: HTMLElement) {
  const copy = card.cloneNode(true) as HTMLElement
  const selects = card.querySelectorAll('select')
  copy.querySelectorAll('select').forEach((select, n) => (select.value = selects[n]!.value))
  for (const name of ['data-task-card', 'aria-label', 'data-dragging']) copy.removeAttribute(name)
  copy.setAttribute('aria-hidden', 'true')
  copy.inert = true
  copy.classList.add('bold-tb-lifted')
  const box = card.getBoundingClientRect()
  copy.style.width = `${box.width}px`
  const root = card.closest<HTMLElement>('[data-ui]')
  ;(root && root !== document.documentElement ? root : document.body).append(copy)
  // Fixed to the window, or to a part of the page that holds what is fixed in it: it is measured, not assumed. The middle,
  // which the slight tilt leaves alone.
  const home = copy.getBoundingClientRect()
  const x = box.left + box.width / 2 - (home.left + home.width / 2)
  const y = box.top + box.height / 2 - (home.top + home.height / 2)
  return {
    moveBy: (dx: number, dy: number) => (copy.style.translate = `${x + dx}px ${y + dy}px`),
    remove: () => copy.remove(),
  }
}

/** How near to an edge the page begins to move, and how far it goes in one frame at the very edge. */
const EDGE = 64
const STEP = 16
/** Below a column's name. */
const UNDER_NAME = 44

/** From -1 to 1: how fast to go, and which way. */
export function pull(at: number, start: number, end: number): number {
  // Between two near edges there is a middle that stands still.
  const edge = Math.min(EDGE, (end - start) / 3)
  if (at < start + edge) return -Math.min(1, (start + edge - at) / edge)
  if (at > end - edge) return Math.min(1, (at - (end - edge)) / edge)
  return 0
}

function scrollerOf(element: HTMLElement): Element {
  for (let one = element.parentElement; one; one = one.parentElement)
    if (
      one.scrollHeight > one.clientHeight + 1 &&
      /auto|scroll/.test(getComputedStyle(one).overflowY)
    )
      return one
  return document.scrollingElement ?? document.documentElement
}

/** One frame: the board sideways, the page up and down. What the columns say stays in sight beside the card. */
export function scrollAtEdge(board: HTMLElement, at: { x: number; y: number }): void {
  const seen = board.getBoundingClientRect()
  const x = pull(at.x, Math.max(0, seen.left), Math.min(window.innerWidth, seen.right))
  if (x) board.scrollLeft += x * STEP
  const page = scrollerOf(board)
  const box = page === document.scrollingElement ? null : page.getBoundingClientRect()
  const top = Math.max(0, box?.top ?? 0)
  const y = pull(at.y, top, Math.min(window.innerHeight, box?.bottom ?? window.innerHeight))
  if (y) page.scrollTop += y * STEP
  const above = top - board.getBoundingClientRect().top
  board.style.setProperty('--said-top', `${Math.max(UNDER_NAME, above + 8)}px`)
}
