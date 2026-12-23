import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { moveInMenu, useMenu } from '../room/menu-primitives.tsx'

const GAP = 4

/**
 * The menu of one card, beside its ⋯. It lies over the canvas instead of in it, so that it neither shrinks with the zoom nor
 * is cut off at the canvas' edge.
 */
export function CardMenu({
  cardId,
  count,
  image,
  back,
  onEdit,
  onLayer,
  onSeveral,
  onCopy,
  onPaste,
  onDuplicate,
  onDelete,
  onClose,
}: {
  cardId: string
  /** How many cards are chosen: copying, duplicating and deleting are for all of them. */
  count: number
  image: boolean
  /** Where the focus goes when it closes; its own button without one. */
  back?: RefObject<HTMLElement | null> | undefined
  onEdit: () => void
  onLayer: (to: 'front' | 'back') => void
  /** From now on every tap adds a card or takes one away. Undefined while it is so already. */
  onSeveral: (() => void) | undefined
  onCopy: () => void
  onPaste: () => void
  onDuplicate: () => void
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
  const all = (act: string) => (count > 1 ? `${act} ${count} cards` : act)
  /** What it says, what it does, and whether the focus goes back at once. */
  const rows: [string, () => void, boolean?][] = [
    ...(count > 1
      ? []
      : ([
          [image ? 'Edit name' : 'Edit text', onEdit, false],
          ['Bring to front', () => onLayer('front')],
          ['Send to back', () => onLayer('back')],
        ] as [string, () => void, boolean?][])),
    ...(onSeveral
      ? ([[count > 1 ? 'Choose more' : 'Choose several', onSeveral]] as [string, () => void][])
      : []),
    [all('Copy'), onCopy],
    ['Paste', onPaste],
    [all('Duplicate'), onDuplicate],
    [all('Delete'), onDelete, false],
  ]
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
      {rows.map(([label, act, focus]) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          className={act === onDelete ? 'mi bad' : 'mi'}
          onClick={run(act, focus)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
