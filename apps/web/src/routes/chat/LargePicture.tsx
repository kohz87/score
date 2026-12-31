import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'

/** A picture whole over the page, outside the text it stands in. A press on it shows it in its real size, and the next one whole again. */
export function LargePicture({
  src,
  alt,
  onClose,
}: {
  src: string
  alt: string
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  const [full, setFull] = useState(false)
  /** Whether the window shows it smaller than it is. */
  const [isSmaller, setSmaller] = useState(false)
  useEffect(() => {
    const element = dialog.current
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (typeof element?.showModal === 'function' && !element.open) element.showModal()
    // The page beneath has keys of its own: Escape closes only this.
    const own = (event: Event) => event.stopPropagation()
    element?.addEventListener('keydown', own)
    return () => {
      element?.removeEventListener('keydown', own)
      if (typeof element?.close === 'function' && element.open) element.close()
      if (from?.isConnected) from.focus()
    }
  }, [])
  const measure = () => {
    const img = picture.current
    if (img) setSmaller(img.naturalWidth > img.clientWidth || img.naturalHeight > img.clientHeight)
  }
  useEffect(() => {
    if (full) return
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [full])
  /** `at`: what was pressed stays under the finger. Without it the picture begins at its corner. */
  const toggle = (at?: { x: number; y: number }) => {
    const [img, box] = [picture.current!, area.current!]
    const before = img.getBoundingClientRect()
    flushSync(() => setFull(!full))
    if (full) return
    if (!at) {
      box.scrollLeft = box.scrollTop = 0
      return
    }
    const now = img.getBoundingClientRect()
    box.scrollLeft += now.left + ((at.x - before.left) / before.width) * now.width - at.x
    box.scrollTop += now.top + ((at.y - before.top) / before.height) * now.height - at.y
  }
  const canPress = full || isSmaller
  return createPortal(
    <dialog
      ref={dialog}
      role="dialog"
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="chat-large"
      aria-label={alt}
      onClick={(event) => {
        // It is drawn in the page's body, but React would tell the message too.
        event.stopPropagation()
        if (!(event.target as Element).closest('button, img')) onClose()
      }}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="chat-large-bar">
        {canPress && (
          <button type="button" onClick={() => toggle()}>
            {full ? 'Fit' : 'Full size'}
          </button>
        )}
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <div
        ref={area}
        className={full ? 'chat-large-area chat-large-area--full' : 'chat-large-area'}
        // For the arrow keys.
        tabIndex={full ? 0 : undefined}
      >
        <img
          ref={picture}
          src={src}
          alt={alt}
          data-press={canPress || undefined}
          onLoad={measure}
          onClick={canPress ? ({ clientX: x, clientY: y }) => toggle({ x, y }) : undefined}
        />
      </div>
    </dialog>,
    document.body,
  )
}

/** A small picture that opens large. `gone`: what stands there when it can't be had any more. */
export function PressPicture({
  src,
  alt,
  label,
  opens = alt,
  className = '',
  picture,
  gone,
}: {
  src: string
  alt: string
  /** What a press does, for who doesn't see it. */
  label: string
  /** The name of the large one, when the small one has none. */
  opens?: string
  className?: string
  picture?: string
  gone: ReactNode
}) {
  const [large, setLarge] = useState(false)
  const [isGone, setGone] = useState(false)
  if (isGone) return gone
  return (
    <>
      <button
        type="button"
        className={`chat-picture-press ${className}`.trimEnd()}
        aria-label={label}
        onClick={() => setLarge(true)}
      >
        <img className={picture} src={src} alt={alt} loading="lazy" onError={() => setGone(true)} />
      </button>
      {large && <LargePicture src={src} alt={opens} onClose={() => setLarge(false)} />}
    </>
  )
}

/** One that a person attached, in the box where they write. */
export const AttachedPicture = ({ mediaId, name }: { mediaId: string; name: string }) => (
  <PressPicture
    src={`/api/media/${encodeURIComponent(mediaId)}`}
    alt=""
    label={`Open the picture ${name}`}
    opens={name}
    gone={null}
  />
)
