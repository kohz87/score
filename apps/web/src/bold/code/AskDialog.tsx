import type { CodeAsk } from '@score/contract'
import { useId, useLayoutEffect, useRef } from 'react'
import { KIND_NAME } from './ask-model.ts'
import { AskCard } from './AskCard.tsx'

/** The question over the page of Code. Closing it answers nothing: it goes on waiting under the bell. */
export function AskDialog({
  ask,
  folderName,
  onClose,
}: {
  ask: CodeAsk
  /** Undefined: as in `AskCard`. */
  folderName: string | undefined
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal?.()
    // Closed before it goes away, so that the focus returns to where it came from.
    return () => element?.close?.()
  }, [])
  const open = ask.state === 'open'
  return (
    <dialog
      ref={dialog}
      className="code-ask-dialog"
      data-protected="block"
      aria-labelledby={title}
      // Escape closes this alone, not the sheet it was opened from.
      onKeyDown={(event) => event.key === 'Escape' && event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="code-ask-frame">
        <div className="code-ask-head">
          <h2 id={title}>
            {KIND_NAME[ask.kind]}
            {open && ' needs your approval'}
          </h2>
          <button type="button" className="code-pill" onClick={onClose}>
            {open ? 'Later' : 'Close'}
          </button>
        </div>
        <AskCard
          focus
          ask={ask}
          folderName={folderName}
          onAnswered={(choice) => {
            // How a push or pull ends is said here; a command's end stands in the terminal.
            if (choice === 'refuse' || ask.kind === 'command') onClose()
          }}
        />
        {open && <p className="code-ask-foot">It also waits under the bell, for 10 minutes.</p>}
      </div>
    </dialog>
  )
}
