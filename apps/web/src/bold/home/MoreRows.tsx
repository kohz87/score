import { useLayoutEffect, useRef, useState } from 'react'
import { toTop } from './brief-place.ts'

/** So many of each part of the brief stand there at first. */
export const FIRST = 3

/** The rows that show, and the button under them that unfolds the rest right there. `left`: more that aren't here at all. */
export function useFirst<T>(
  rows: readonly T[],
  { of, size = () => 1, left = 0 }: { of: string; size?: (row: T) => number; left?: number },
): { shown: readonly T[]; more: React.ReactNode } {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const was = useRef(open)
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    // The long list went from under the reader's eyes.
    const part = button.current?.closest('.bold-brief-part')
    const top = part?.closest('.stream')?.getBoundingClientRect().top ?? 0
    if (!open && part && part.getBoundingClientRect().top < top) toTop(part)
  }, [open])
  const folds = rows.length > FIRST
  const hidden = rows.slice(FIRST).reduce((sum, row) => sum + size(row), left)
  const says = open ? 'Show fewer' : `${hidden} more`
  return {
    shown: open ? rows : rows.slice(0, FIRST),
    more: (
      <>
        {left > 0 && (open || !folds) && (
          <p className="bold-home-quiet bold-brief-left">and {left} more</p>
        )}
        {folds && (
          <button
            ref={button}
            type="button"
            className="btn sm ghost bold-brief-more"
            aria-expanded={open}
            aria-label={`${says}: ${of}`}
            onClick={() => setOpen((value) => !value)}
          >
            {says}
          </button>
        )}
      </>
    ),
  }
}
