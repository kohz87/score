import { useEffect, useId, useRef, type ReactNode } from 'react'
import './context.css'

/** The words under the message box and what opens from them. Escape, a press beside it and leaving it by keyboard close it. */
export function MeterPanel({
  name,
  words,
  isFull = false,
  open,
  onOpen,
  children,
}: {
  name: string
  words: ReactNode
  isFull?: boolean
  open: boolean
  onOpen: (open: boolean) => void
  children: ReactNode
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const change = useRef(onOpen)
  useEffect(() => {
    change.current = onOpen
  })
  useEffect(() => {
    if (!open) return
    const outside = ({ target }: PointerEvent) => {
      if (!root.current?.contains(target as Node)) change.current(false)
    }
    // Also after the button that had the focus can't be pressed any more, and before a sheet beneath it.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      change.current(false)
      button.current?.focus({ preventScroll: true })
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])
  return (
    <div
      className="chat-ctx"
      ref={root}
      onBlur={({ relatedTarget, currentTarget }) => {
        // A button that goes while it has the focus leaves none.
        if (open && relatedTarget && !currentTarget.contains(relatedTarget)) onOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        className={`bold-context-meter chat-ctx-bar-trigger cx-meter${isFull ? ' is-full' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => onOpen(!open)}
      >
        {words}
      </button>
      {open && (
        <div
          className="chat-ctx-panel cx-panel"
          id={id}
          role="dialog"
          aria-label={`${name} context details`}
        >
          <h3>{name}’s context</h3>
          {children}
        </div>
      )}
    </div>
  )
}
