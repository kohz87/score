import { useEffect, useRef, type ReactNode } from 'react'

/** The tree or the side: a column, and where there is no room for it a sheet over the page. */
export function CodePanel({
  side,
  label,
  sheet,
  open,
  onClose,
  children,
}: {
  side: 'tree' | 'side'
  label: string
  sheet: boolean
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal?.()
    else if (!open && element.open) element.close?.()
  }, [open, sheet])
  if (!sheet)
    return (
      <aside className={`code-${side}`} aria-label={label}>
        {children}
      </aside>
    )
  return (
    <dialog
      ref={dialog}
      className="code-sheet"
      data-side={side}
      aria-label={label}
      onClose={onClose}
      // A press beside the sheet closes it.
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="code-sheet-in">
        <div className="code-sheet-head">
          <h2>{label}</h2>
          <button type="button" className="btn sm" onClick={onClose}>
            Close
          </button>
        </div>
        <div className={`code-${side}`}>{children}</div>
      </div>
    </dialog>
  )
}
