import { useId, useRef, type ReactNode } from 'react'
import { useWindow } from '../running/use-window.ts'
import { useShownOutput } from '../running/running-window.ts'
import '../running/running.css'
import './work-status.css'

/** Over the page, for a chat and for Home. The output of a command opens in front of it, and closing that leads back here. */
export function WorkDialog({
  sub,
  onClose,
  children,
}: {
  sub?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const isBehind = useShownOutput() !== null
  useWindow(dialog, onClose, isBehind)
  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className={`run-dialog wst-dialog${isBehind ? ' is-behind' : ''}`}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        if (!isBehind) onClose()
      }}
      onClick={({ target, currentTarget }) => {
        // On the page beneath it.
        if (target === currentTarget) onClose()
      }}
    >
      <div className="wst-window">
        <div className="run-dialog-head">
          <h2 id={id} tabIndex={-1}>
            Work status
          </h2>
          <button type="button" className="btn sm ghost" onClick={onClose}>
            Close
          </button>
        </div>
        {sub && <p className="goal-quiet wst-sub">{sub}</p>}
        {children}
      </div>
    </dialog>
  )
}
