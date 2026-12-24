import { useLayoutEffect, type RefObject } from 'react'
import { COVERED, STAGE } from '../board-sight.ts'

/** The most it has covered: room under the last card. It never shrinks while the board is open, or cards would jump. */
const MOST = '--board-below'

/** Tells the stage how much of the canvas the bar covers, so that it can be scrolled past it and new cards lie above it. */
export function useBarRoom(bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const stage = bar.current?.closest<HTMLElement>(`.${STAGE}`)
    if (!bar.current || !stage) return
    let most = 0
    const measure = () => {
      if (!bar.current) return
      const covered = Math.ceil(
        stage.getBoundingClientRect().bottom - bar.current.getBoundingClientRect().top,
      )
      most = Math.max(most, covered)
      stage.style.setProperty(COVERED, `${covered}px`)
      stage.style.setProperty(MOST, `${most}px`)
    }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const sizes = new ResizeObserver(measure)
    sizes.observe(bar.current)
    return () => sizes.disconnect()
  }, [bar])
}
