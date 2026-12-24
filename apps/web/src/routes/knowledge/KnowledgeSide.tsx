import type { ReactNode } from 'react'
import { Modal } from './KnowledgeDialogs.tsx'

/** What is known about a note or a file: beside it, or in a sheet over it where the page has no room for a column. */
export function KnowledgeSide({
  label,
  fits,
  open,
  onClose,
  children,
}: {
  label: string
  fits: boolean
  /** Whether somebody asked for the sheet. */
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  if (fits)
    return (
      <aside className="kn-side" aria-label={label}>
        {children}
      </aside>
    )
  if (!open) return null
  return (
    <Modal title="Properties" className="kn-side-sheet" onClose={onClose}>
      <button type="button" className="kn-side-close" onClick={onClose}>
        Close
      </button>
      <div className="kn-side" role="group" aria-label={label}>
        {children}
      </div>
    </Modal>
  )
}
