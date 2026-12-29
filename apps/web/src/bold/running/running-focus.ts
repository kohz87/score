import type { RunningItem } from '@score/contract'
import { useEffect, useLayoutEffect, useRef, type FocusEvent } from 'react'
import { keyOf } from './running-model.ts'

// A line goes away under the person's hands: when it ended after their Stop, or when its failure was looked at. The keyboard goes on
// from where it stood, not from the top of the page.

const ROW = '[data-run]'
const LIST = '[data-runs]'
const usable = 'button:not(:disabled)'

function lost(): boolean {
  const at = document.activeElement
  return !at || at === document.body || (at instanceof HTMLButtonElement && at.disabled)
}

/** To the line that stands there now, else to the heading of the window or the card, else to the strip's button. */
export function focusLine(list: Element | null, at: number): void {
  const rows = list?.isConnected ? [...list.querySelectorAll(ROW)] : []
  const places = [
    rows[Math.min(Math.max(at, 0), rows.length - 1)]?.querySelector<HTMLElement>(usable),
    ...document.querySelectorAll<HTMLElement>('.wst-dialog h2[tabindex], .wst-card h3[tabindex]'),
    ...document.querySelectorAll<HTMLElement>(`.goal-strip ${usable}`),
  ]
  for (const place of places) {
    // One that isn't shown doesn't take it.
    place?.focus({ preventScroll: true })
    if (place && document.activeElement === place) return
  }
}

/** The line of a list that something is in. */
export function placeOf(element: Element): { list: Element | null; at: number } {
  const row = element.closest(ROW)
  const list = row?.closest(LIST) ?? null
  return { list, at: row && list ? [...list.querySelectorAll(ROW)].indexOf(row) : -1 }
}

/** For the list itself. */
export function useFocusKept(items: readonly RunningItem[]) {
  const list = useRef<HTMLDivElement & HTMLUListElement>(null)
  const had = useRef<{ key: string; at: number } | null>(null)
  useLayoutEffect(() => {
    const was = had.current
    if (!was) return
    const at = items.findIndex((one) => keyOf(one) === was.key)
    if (at !== -1) was.at = at
    if (lost()) focusLine(list.current, was.at)
  }, [items])
  useEffect(
    () => () => {
      const was = had.current
      if (was) queueMicrotask(() => lost() && focusLine(null, 0))
    },
    [],
  )
  return {
    ref: list,
    onFocus: ({ target }: FocusEvent) => {
      const { at } = placeOf(target)
      const item = items[at]
      had.current = item ? { key: keyOf(item), at } : null
    },
    onBlur: ({ target }: FocusEvent) => {
      // Left by the person, not taken from them.
      if (target.isConnected && !(target instanceof HTMLButtonElement && target.disabled))
        had.current = null
    },
  }
}
