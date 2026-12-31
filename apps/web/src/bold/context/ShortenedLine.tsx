import type { ChatShortening } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import { Markdown } from '../../routes/chat/Markdown.tsx'
import { useWindow } from '../running/use-window.ts'
import { keptQuery, sizesOf } from './shortenings.ts'
import './context.css'

/** The quiet line where the program summed up what was said before, with what it kept of it. */
export function ShortenedLine({
  item,
  name,
  isNamed,
}: {
  item: ChatShortening
  name: string
  /** Several agents write here, and each has a chat of its own to shorten. */
  isNamed: boolean
}) {
  const [open, setOpen] = useState(false)
  const sizes = sizesOf(item)
  const words = isNamed
    ? `${name}: the conversation was shortened here`
    : item.byYou
      ? 'You shortened the conversation here'
      : 'The conversation was shortened here'
  return (
    <>
      <div className="bold-topic-divider cx-line" role="note">
        <span className="bold-topic-rule" aria-hidden="true" />
        <span className="bold-topic-text">
          {words}
          {sizes && (
            <>
              {' · '}
              <span className="cx-nb">{sizes}</span>
            </>
          )}
          {item.hasSummary && (
            <>
              <span className="cx-sep"> · </span>
              <button
                type="button"
                className="cx-kept"
                aria-haspopup="dialog"
                onClick={() => setOpen(true)}
              >
                What it kept
              </button>
            </>
          )}
        </span>
        <span className="bold-topic-rule" aria-hidden="true" />
      </div>
      {open && <KeptWindow id={item.id} name={name} onClose={() => setOpen(false)} />}
    </>
  )
}

function KeptWindow({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const { data, isError } = useQuery(keptQuery(id))
  useWindow(dialog, onClose)
  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="cx-dialog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={({ target, currentTarget }) => {
        // On the page beneath it.
        if (target === currentTarget) onClose()
      }}
    >
      <div className="cx-window">
        <div className="cx-window-head">
          <h2 id={title} tabIndex={-1}>
            What it kept
          </h2>
          <button type="button" className="btn sm ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="goal-quiet">{name} goes on with this. The chat you see stayed as it was.</p>
        {data === undefined ? (
          <p role="status">
            {isError ? 'Couldn’t load it. Close this and try again.' : 'Loading…'}
          </p>
        ) : (
          <Markdown text={data} />
        )}
      </div>
    </dialog>
  )
}
