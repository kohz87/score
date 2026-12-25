import { useEffect, useId, useRef, useState } from 'react'
import { useMenuPlacement } from '../room/menu-placement.ts'
import { DotsIcon, moveInMenu, useMenu } from '../room/menu-primitives.tsx'

/** On a phone: what else can be done with a suggestion, beside its one button. */
export function SuggestionMenu({
  title,
  items,
}: {
  title: string
  items: readonly { label: string; go: () => void }[]
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  useMenuPlacement(root, open)
  const close = useMenu(open, setOpen, root, trigger)
  // Under the last row it would hang below what shows of the chat.
  useEffect(() => {
    if (open) menu.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open])
  return (
    <span className="bold-job-menu-wrap" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="icon-btn sm"
        aria-label={`More: ${title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <DotsIcon />
      </button>
      {open && (
        <div
          ref={menu}
          className="menu bold-job-menu"
          id={id}
          role="menu"
          aria-label={title}
          data-protected="flex"
          onKeyDown={moveInMenu}
        >
          {items.map(({ label, go }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className="mi"
              onClick={() => {
                close()
                go()
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
