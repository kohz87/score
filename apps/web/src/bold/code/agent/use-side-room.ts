import { useCallback, useState } from 'react'
import { useMediaQuery } from '../../../data/use-media.ts'
import { remember, remembered } from '../code-links.ts'
import { mostWide, SIDE_LEAST, sideWide, wantedWidth } from './side-width.ts'

/** The widths of the tree (code-page.css). */
const TREE = 220
const TREE_NARROW = 180

/** How wide the side is, and whether there is room for it beside the text at all. */
export function useSideRoom() {
  const narrow = useMediaQuery('(width <= 1180px)')
  const [whole, setWhole] = useState(0)
  const [wanted, setWanted] = useState(() => wantedWidth(remembered('sideWidth')))
  const measure = useCallback((element: HTMLElement | null) => {
    if (!element) return
    const read = () => setWhole(Math.floor(element.clientWidth))
    read()
    if (typeof ResizeObserver !== 'function') return
    const watch = new ResizeObserver(read)
    watch.observe(element)
    return () => watch.disconnect()
  }, [])
  const most = mostWide(whole, narrow ? TREE_NARROW : TREE)
  return {
    measure,
    most,
    fits: most >= SIDE_LEAST,
    width: sideWide(wanted, most),
    setWidth(width: number) {
      setWanted(width)
      remember('sideWidth', String(width))
    },
  }
}
