import { useCallback, useEffect, useRef, useState } from 'react'
import { PRESSED } from '../../routes/chat/hold-place.ts'

/** Where the reader counts as "at the end", so new and growing messages keep being followed. */
export const FOLLOW_SLACK = 80

const distance = (scroller: Element) =>
  scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
type Shown = { part: Element; at: number }[]
/** What begins inside the view, and how far below its top; the bottom comes first, where who is followed reads. */
function shownIn(scroller: Element): Shown {
  const { top } = scroller.getBoundingClientRect()
  const shown: Shown = []
  let within: Element | null = scroller
  while (within) {
    const parts: Element[] = [...within.children].reverse()
    within = null
    for (const part of parts) {
      const box = part.getBoundingClientRect()
      if (box.height === 0) continue
      if (box.bottom <= top) break
      if (box.top >= top) shown.push({ part, at: box.top - top })
      else within = part
    }
  }
  return shown
}
/** Whether none of it went down by as much as the stream went up, as all of it does when a reader scrolls. */
function isHeldIn(scroller: Element, shown: Shown, up: number): boolean {
  const { top } = scroller.getBoundingClientRect()
  const left = shown.filter(({ part }) => part.isConnected)
  return (
    left.length > 0 &&
    left.every(({ part, at }) => Math.abs(part.getBoundingClientRect().top - top - at - up) > 1)
  )
}
/** What each stream knows of its reader, and how it takes them to its end. */
const followed = new WeakMap<Element, { is: () => boolean; toEnd: () => void }>()

/**
 * Whether the stream's reader is to be kept at its end. Near the end isn't enough: a fold can leave somebody there who was
 * reading further up. Whoever else moves the stream asks here.
 */
export const keepsEnd = (scroller: Element) =>
  distance(scroller) <= 1 ||
  (distance(scroller) < FOLLOW_SLACK && (followed.get(scroller)?.is() ?? true))

/**
 * The person wrote something: they are taken to it from wherever they were reading, and stay with it while it grows. Nobody
 * else’s message does that.
 * `letGo`: of the message that a link went to.
 */
export function showOwn(
  stream: Element | null = document.getElementById('bold-room-stream'),
  letGo?: () => void,
): void {
  letGo?.()
  if (stream) followed.get(stream)?.toEnd()
}

/**
 * Keeps a scrolling message stream at its end: a room or job opened from another starts there, and new, growing or
 * highlighting messages follow a reader who is still at the end. Someone who scrolled up to read is left alone, and
 * `paused` (a link seeking to one message) leaves the scroll to that seek. While a message is being edited nothing is
 * followed: the text the person is in stays where it is, and closing the box moves nothing either. The same goes for what
 * a person opens in a code block (`data-held`).
 * Returns the ref callback for the scrolling element.
 */
export function useFollowEnd(
  resetKey: string,
  paused: boolean,
): (element: HTMLElement | null) => void {
  // The element lives in a ref (it is scrolled, not rendered); the counter re-runs the effect when it mounts or changes.
  const holder = useRef<HTMLElement | null>(null)
  const [mounted, setMounted] = useState(0)
  const following = useRef(true)
  const shown = useRef(resetKey)
  /** Where the stream stood when a link began to seek; null while none does. */
  const soughtFrom = useRef<number | null>(null)

  useEffect(() => {
    const element = holder.current
    if (!element) return
    if (shown.current !== resetKey) {
      shown.current = resetKey
      following.current = true
    }
    const left = () => distance(element)
    const atEnd = () => left() < FOLLOW_SLACK
    // The link let go in the same step in which it scrolled: no scroll event has said yet that the reader left the end.
    if (paused) soughtFrom.current ??= element.scrollTop
    else {
      if (soughtFrom.current !== null && element.scrollTop !== soughtFrom.current)
        following.current = atEnd()
      soughtFrom.current = null
    }
    // The scroll event arrives a frame after the scroll, but the observer below runs in a microtask: a reader who just
    // scrolled up while a reply streams would be snapped back. So the position is compared at every snap, and wheel,
    // touch and key input leave the end at once.
    let lastTop = element.scrollTop
    let lastHeight = element.scrollHeight
    // Up means the reader moved: a stream that got shorter also lowers scrollTop (the browser clamps it), and that
    // is not the reader leaving the end.
    // Still on the last pixel is not leaving either: a view that got taller (the needs-you chip's row went) is clamped.
    // And when something above folds while more comes below, the browser holds what they see about in its place.
    let seen = shownIn(element)
    const movedUp = () =>
      element.scrollTop < lastTop - 1 &&
      element.scrollHeight >= lastHeight &&
      left() > 1 &&
      !isHeldIn(element, seen, lastTop - element.scrollTop)
    /** How far from the end a press left the reader, until they scroll; null when that says nothing. */
    let put: number | null = null
    const remember = () => {
      lastTop = element.scrollTop
      lastHeight = element.scrollHeight
      // Nobody else can leave the end.
      seen = following.current ? shownIn(element) : []
      // What changed size around them since then moved nobody.
      if (put !== null) put = left()
    }
    const leave = () => {
      following.current = false
    }
    let edited = false
    const toEnd = () => {
      const was = edited
      // From the moment the person is in the box until it closes; one kept from an earlier visit holds nothing yet.
      const box = element.querySelector('.bold-edit')
      edited = box !== null && (was || box.contains(document.activeElement))
      if (edited || was) {
        // Closed again: whoever is at the end now is followed from here on.
        following.current = !edited && atEnd()
        remember()
        return
      }
      if (movedUp()) leave()
      if (following.current && !paused) element.scrollTop = element.scrollHeight
      remember()
    }
    const onScroll = () => {
      // The scroll of the press itself, which is told a frame later, or of the browser holding the text in its place: the
      // reader didn't go anywhere.
      if (put !== null && left() > 1 && Math.abs(left() - put) <= 1) return remember()
      put = null
      following.current = !movedUp() && atEnd()
      remember()
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) leave()
    }
    const onKey = (event: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) leave()
    }
    followed.set(element, {
      is: () => following.current,
      toEnd() {
        following.current = true
        // What the person wrote comes before a link's place, and before a box that they have left.
        soughtFrom.current = null
        edited = false
        element.scrollTop = element.scrollHeight
        remember()
      },
    })
    toEnd()
    // Text streaming in, a code block highlighting, a card appearing: all are DOM changes under the stream.
    // Interaction UI (the hover action row, menus, popovers) is not content: it must never move the reader.
    const ui = '.bold-acts, [role="menu"], [role="dialog"], [role="listbox"], .menu'
    const inUi = (node: Node | null) => {
      const el = node instanceof Element ? node : (node?.parentElement ?? null)
      return !!el?.closest(ui)
    }
    // What the person opened or closed in a code block stays under their eyes; the end is followed again from the end only.
    const isHeld = (node: Node | null) =>
      !!(node instanceof Element ? node : node?.parentElement)?.closest('[data-held]')
    // Folding can bring the end close to somebody who was reading further up: only on the end itself are they followed again.
    const stay = () => {
      following.current = left() <= 1 || (following.current && atEnd())
      put = following.current ? null : left()
      remember()
    }
    const isContent = (record: MutationRecord) => {
      if (inUi(record.target)) return false
      if (record.type === 'characterData') return true
      const nodes = [...record.addedNodes, ...record.removedNodes]
      return nodes.length === 0 || nodes.some((node) => !inUi(node))
    }
    const mutations = new MutationObserver((records) => {
      if (!edited && records.every((record) => isHeld(record.target))) {
        stay()
        return
      }
      // Only content that grew the stream moves it; a change that adds no height (a focus ring, a swapped label) never does.
      if (!edited && (!records.some(isContent) || element.scrollHeight <= lastHeight)) {
        if (movedUp()) leave()
        remember()
        return
      }
      toEnd()
    })
    mutations.observe(element, { childList: true, subtree: true, characterData: true })
    // The stream's own box getting shorter (the context bar filling in its meter, the needs-you cards arriving, a
    // taller composer) leaves the end without any change inside it (3.22.0 gate): keep the end while following.
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => toEnd()) : null
    resize?.observe(element)
    // An image or an embedded preview that finishes loading grows its message without a DOM change.
    const onLoad = (event: Event) => (isHeld(event.target as Node) ? stay() : toEnd())
    element.addEventListener('load', onLoad, true)
    element.addEventListener(PRESSED, stay)
    element.addEventListener('scroll', onScroll, { passive: true })
    element.addEventListener('wheel', onWheel, { passive: true })
    element.addEventListener('touchmove', leave, { passive: true })
    element.addEventListener('keydown', onKey)
    return () => {
      followed.delete(element)
      mutations.disconnect()
      resize?.disconnect()
      element.removeEventListener('load', onLoad, true)
      element.removeEventListener(PRESSED, stay)
      element.removeEventListener('scroll', onScroll)
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('touchmove', leave)
      element.removeEventListener('keydown', onKey)
    }
  }, [mounted, resetKey, paused])

  return useCallback((element: HTMLElement | null) => {
    if (holder.current === element) return
    holder.current = element
    setMounted((count) => count + 1)
  }, [])
}
