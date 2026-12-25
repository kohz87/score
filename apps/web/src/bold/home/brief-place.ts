/**
 * Puts the card, or a part of it, right under the bar at the top, with the room its `scroll-margin-top` says: the same after
 * opening the page, after folding and unfolding, and after a jump to it. What is shorter stays at the end of the chat.
 */
export function toTop(element: Element | null | undefined): void {
  const stream = element?.closest('.stream')
  if (!element || !stream) return
  const room = Number.parseFloat(getComputedStyle(element).scrollMarginTop) || 0
  const from = stream.getBoundingClientRect().top
  stream.scrollTop += element.getBoundingClientRect().top - from - room
  // The browser says so a frame later: until then what follows the end of the chat would go back there.
  stream.dispatchEvent(new Event('scroll'))
}
