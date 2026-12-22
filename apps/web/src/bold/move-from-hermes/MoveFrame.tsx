import { useEffect, useId, useRef, type ReactNode } from 'react'
import './move.css'

/** Focus goes back to the button a dialog came from, or to what is still there of its page. */
export function focusBack(...ids: string[]) {
  window.setTimeout(() => {
    const target = ids.map((id) => document.getElementById(id)).find((one) => one !== null)
    if (!target) return
    if (target.tabIndex < 0) target.tabIndex = -1
    target.focus()
  }, 0)
}

/** The dialog of every question here. It decides something for the person, so it is a protected surface. */
export function MoveFrame({
  title,
  foot,
  children,
  onClose,
}: {
  title: string
  /** The buttons: they stay in view while the rest scrolls. */
  foot: ReactNode
  children: ReactNode
  /** Undefined while it can't be closed. */
  onClose: (() => void) | undefined
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => dialog.current?.showModal?.(), [])
  return (
    <dialog
      ref={dialog}
      className="bold-move-dialog"
      data-protected="block"
      aria-labelledby={titleId}
      // Escape closes this dialog alone, not the panel it was opened from.
      onKeyDown={(event) => event.key === 'Escape' && event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault()
        onClose?.()
      }}
    >
      <div className="bold-move-frame">
        <h2 id={titleId}>{title}</h2>
        <div className="bold-move-body">{children}</div>
        <div className="bold-move-foot">{foot}</div>
      </div>
    </dialog>
  )
}
