import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'

export type KnowledgeMenuItem = {
  label: string
  bad?: boolean
  /** A download is a link, so the browser saves the file itself. */
  href?: string
  /** Only says something: why the rest isn't here. */
  said?: true
  onPick?: () => void
}

/** Every ⋯ on the Knowledge page (list, folder, note, file): arrows, Home/End, Escape returns focus to the ⋯. */
export function KnowledgeMenu({
  label,
  name,
  head,
  reachable = true,
  items,
}: {
  /** The ⋯ button's name. */
  label: string
  /** The open menu's name. */
  name: string
  /** What the menu is about; shown on top of the phone's bottom sheet. */
  head: ReactNode
  /** Whether Tab stops at the ⋯: in a tree only at the one of the row that has the focus. */
  reachable?: boolean
  items: readonly KnowledgeMenuItem[]
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  useEffect(() => {
    if (!open) return
    const first = requestAnimationFrame(() => {
      // Far down in a list that scrolls, the menu would end below its edge.
      root.current?.querySelector('[role="menu"]')?.scrollIntoView?.({ block: 'nearest' })
      root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
    })
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      cancelAnimationFrame(first)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])
  function move(event: ReactKeyboardEvent<HTMLElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const entries = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    event.preventDefault()
    const at = entries.indexOf(document.activeElement as HTMLElement)
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? entries.length - 1
          : event.key === 'ArrowDown'
            ? (at + 1) % entries.length
            : (at - 1 + entries.length) % entries.length
    entries[next]?.focus()
  }
  return (
    <span className="bold-knowledge-fmenu" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="bold-knowledge-dots"
        tabIndex={reachable ? undefined : -1}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="bold-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </button>
      {open && (
        // 3.27.1 review: a real scrim (shown only on a phone) takes the dismissing tap, so it can't open what lies beneath.
        <span
          className="bold-knowledge-scrim"
          aria-hidden="true"
          onClick={() => {
            setOpen(false)
            trigger.current?.focus()
          }}
        />
      )}
      {open && (
        <div
          className="menu bold-knowledge-menu"
          id={menuId}
          role="menu"
          aria-label={name}
          onKeyDown={move}
        >
          <span className="bold-knowledge-menu-head" aria-hidden="true">
            <span className="bold-knowledge-menu-grip" />
            {head}
          </span>
          {items.map((item) =>
            item.said ? (
              <span
                key={item.label}
                className="bold-knowledge-menu-said"
                role="menuitem"
                aria-disabled="true"
                tabIndex={-1}
              >
                {item.label}
              </span>
            ) : item.href ? (
              <a
                key={item.label}
                className="mi"
                role="menuitem"
                href={item.href}
                download
                onClick={() => setOpen(false)}
              >
                {item.label}
              </a>
            ) : (
              <button
                key={item.label}
                type="button"
                className={item.bad ? 'mi bad' : 'mi'}
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  // A dialog gives the focus back to where it was when it opened.
                  trigger.current?.focus()
                  item.onPick?.()
                }}
              >
                {item.label}
              </button>
            ),
          )}
        </div>
      )}
    </span>
  )
}
