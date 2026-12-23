import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { moveInMenu, useMenu } from '../room/menu-primitives.tsx'

const GAP = 4

/**
 * The menu of one card, beside its ⋯. It lies over the canvas instead of in it, so that it neither shrinks with the zoom nor
 * is cut off at the canvas' edge.
 */
export function CardMenu({
  cardId,
  back,
  onEdit,
  onLayer,
  onDelete,
  onClose,
}: {
  cardId: string
  /** Where the focus goes when it closes; its own button without one. */
  back?: RefObject<HTMLElement | null> | undefined
  onEdit: () => void
  onLayer: (to: 'front' | 'back') => void
  onDelete: () => void
  onClose: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const close = useMenu(true, onClose, root, trigger)
  useLayoutEffect(() => {
    const button = document.getElementById(`board-more-${cardId}`)
    const menu = root.current
    const area = menu?.offsetParent
    trigger.current = back?.current ?? button
    if (!button || !menu || !area) return
    const [from, room] = [button.getBoundingClientRect(), area.getBoundingClientRect()]
    const inside = (place: number, size: number, most: number) =>
      Math.max(GAP, Math.min(place, most - size - GAP))
    setAt({
      left: inside(from.right - room.left - menu.offsetWidth, menu.offsetWidth, room.width),
      top: inside(from.bottom - room.top + GAP, menu.offsetHeight, room.height),
    })
  }, [cardId, back])
  const run =
    (act: () => void, focus = true) =>
    () => {
      close(focus)
      act()
    }
  return (
    <div
      ref={root}
      className="menu board-menu"
      role="menu"
      aria-label="Card menu"
      style={at ?? { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={moveInMenu}
      // The menu key opens this one; when it is let go the browser would lay its own over it.
      onContextMenu={(event) => event.preventDefault()}
    >
      <button type="button" role="menuitem" className="mi" onClick={run(onEdit, false)}>
        Edit text
      </button>
      <button type="button" role="menuitem" className="mi" onClick={run(() => onLayer('front'))}>
        Bring to front
      </button>
      <button type="button" role="menuitem" className="mi" onClick={run(() => onLayer('back'))}>
        Send to back
      </button>
      <button type="button" role="menuitem" className="mi bad" onClick={run(onDelete, false)}>
        Delete
      </button>
    </div>
  )
}
