import { flushSync } from 'react-dom'

/** Told to the stream when a press folded or opened something in it (follow-end.ts). */
export const PRESSED = 'score:pressed'

/**
 * For the two frames of a change the browser doesn't move the scroller by itself: it would hold on to something below
 * what changes.
 */
export function anchorOff(scroller: HTMLElement) {
  scroller.style.setProperty('overflow-anchor', 'none')
  requestAnimationFrame(() => {
    // Chrome remembers what it held on to and would catch up later; it forgets that when the place changes.
    const { scrollTop } = scroller
    for (const top of [scrollTop + 1, scrollTop - 1, scrollTop]) scroller.scrollTop = top
    requestAnimationFrame(() => void scroller.style.removeProperty('overflow-anchor'))
  })
}

function scrollerOf(element: HTMLElement): HTMLElement | null {
  let scroller = element.parentElement
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
    scroller = scroller.parentElement
  return scroller
}

/**
 * Folding and opening change no text and may leave the scroll as it is: the stream has to ask again where its reader
 * stands. Who is still at the end stays followed; who isn't any more is left alone (follow-end.ts).
 */
export function askPlace(inside: HTMLElement, scroller = scrollerOf(inside)) {
  scroller?.dispatchEvent(new Event(PRESSED))
  scroller?.dispatchEvent(new Event('scroll'))
}

/**
 * A press that folds or opens something keeps the place of what the person looks at. The pressed line stays where it is;
 * when it goes and another one takes its place (`then`), that ends where it ended, so nothing below moves.
 */
export function holdPlace(pressed: HTMLElement, change: () => void, then?: HTMLElement) {
  const scroller = scrollerOf(pressed)
  const placeOf = (element: HTMLElement) => element.getBoundingClientRect()[then ? 'bottom' : 'top']
  const before = placeOf(pressed)
  if (scroller) anchorOff(scroller)
  flushSync(change)
  if (!scroller) return
  scroller.scrollTop += placeOf(then ?? pressed) - before
  askPlace(pressed, scroller)
}
