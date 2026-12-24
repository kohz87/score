import { useLayoutEffect, useRef, type ReactNode } from 'react'
import './quick-box.css'

/** A small window at the top of Code: a field and what belongs to it. Escape and a press beside it close it. */
export function QuickBox({
  label,
  onClose,
  children,
}: {
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  // Before the page is without it: only a dialog that is still there gives the focus back to where it was.
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal?.()
    return () => element?.close?.()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="code-quick"
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="code-quick-in">{children}</div>
    </dialog>
  )
}
