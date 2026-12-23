import { useEffect, useRef, useState } from 'react'

/** The picture an agent took of a page, small in its step and whole over the page. A page draws it, so it is never a link. */
export function StepPicture({ mediaId }: { mediaId: string }) {
  const [large, setLarge] = useState(false)
  // Pictures are kept as long as the replay.
  const [gone, setGone] = useState(false)
  const src = `/api/media/${encodeURIComponent(mediaId)}`
  if (gone) return <p className="chat-step-cut">Score no longer keeps this picture.</p>
  return (
    <>
      <button
        type="button"
        className="chat-step-picture"
        aria-label="Open the picture of the page"
        onClick={() => setLarge(true)}
      >
        <img
          src={src}
          alt="The page as the agent saw it"
          loading="lazy"
          onError={() => setGone(true)}
        />
      </button>
      {large && <LargePicture src={src} onClose={() => setLarge(false)} />}
    </>
  )
}

function LargePicture({ src, onClose }: { src: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (typeof element?.showModal === 'function' && !element.open) element.showModal()
    return () => {
      if (typeof element?.close === 'function' && element.open) element.close()
      if (from?.isConnected) from.focus()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      role="dialog"
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="chat-step-large"
      aria-label="The page as the agent saw it"
      onClick={({ target, currentTarget }) => target === currentTarget && onClose()}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <button type="button" className="chat-step-large-close" onClick={onClose}>
        Close
      </button>
      <img src={src} alt="The page as the agent saw it" />
    </dialog>
  )
}
