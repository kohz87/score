import { useLayoutEffect, useRef, useState } from 'react'
import { moveInMenu, useMenu } from '../room/menu-primitives.tsx'

const GAP = 4

/**
 * The menu of one card, beside its ⋯. It lies over the canvas instead of in it, so that it neither shrinks with the zoom nor
 * is cut off at the canvas' edge.
 */
export function CardMenu({
  cardId,
  onEdit,
  onLayer,
  onDelete,
  onClose,
}: {
  cardId: string
  onEdit: () => void
  onLayer: (to: 'front' | 'back') => void
  onDelete: () => void
  onClose: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const close = useMenu(true, onClose, root, trigger)
  useLayoutEffect(() => {
    const button = document.getElementById(`board-more-${cardId}`)
    const menu = root.current
    const area = menu?.offsetParent
    trigger.current = button as HTMLButtonElement | null
    if (!button || !menu || !area) return
    const [from, room] = [button.getBoundingClientRect(), area.getBoundingClientRect()]
    const inside = (place: number, size: number, most: number) =>
      Math.max(GAP, Math.min(place, most - size - GAP))
    setAt({
      left: inside(from.right - room.left - menu.offsetWidth, menu.offsetWidth, room.width),
      top: inside(from.bottom - room.top + GAP, menu.offsetHeight, room.height),
    })
  }, [cardId])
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
