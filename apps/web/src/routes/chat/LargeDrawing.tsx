import type { DrawnKind } from '@score/contract'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DrawingFrame, type Size } from './DrawingFrame.tsx'
import { DrawnLabel, drawnName } from './DrawnLabel.tsx'
import { EscapeContext } from './PageFrame.tsx'
import { isPlainDialog, useModal } from './use-modal.ts'
import './large-drawing.css'

/** An SVG that says nothing of its size gets this one from a browser. */
const USUAL: Size = { width: 300, height: 150 }

/**
 * A page, a drawing or a diagram large over the page (decision 284). It opens whole; a drawing can be enlarged and is moved then. It
 * is in the same walls as in the chat, where it makes room for this one meanwhile.
 */
export function LargeDrawing({
  kind,
  agent,
  title,
  drawing,
  save,
  onClose,
  children,
}: {
  kind: DrawnKind
  agent: string | null | undefined
  title: string
  /** An SVG; left out, `children` is what is shown. */
  drawing?: { run: string; svg: string; size?: Size } | undefined
  /** What saves it, once it is asked for. */
  save?: ((onClose: () => void) => ReactNode) | undefined
  onClose: () => void
  children?: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)
  const [found, setFound] = useState<Size | null>(null)
  /** How wide it is enlarged, in pixels; null: whole. */
  const [wide, setWide] = useState<number | null>(null)
  useModal(dialog)
  const named = drawnName(kind, agent, title)
  const size = drawing?.size ?? found ?? USUAL
  /** Pressed in a page, the dialog hears nothing of it. */
  const escape = useCallback(
    () => void dialog.current?.dispatchEvent(new Event('cancel', { cancelable: true })),
    [],
  )
  function enlarge() {
    const { clientWidth, clientHeight } = area.current!
    const whole = Math.min(clientWidth, (clientHeight * size.width) / size.height)
    setWide(Math.max(size.width, 2 * whole))
  }
  return createPortal(
    <dialog
      ref={dialog}
      role="dialog"
      open={isPlainDialog()}
      className="drawn-large"
      aria-label={named}
      onClick={(event) => {
        // It is drawn in the page's body, but React would tell the message too.
        event.stopPropagation()
        // Beside it; or a link in it that leads to another place.
        if (event.target === dialog.current || (event.target as Element).closest('a')) onClose()
      }}
      onCancel={(event) => {
        event.preventDefault()
        if (saving) setSaving(false)
        else onClose()
      }}
    >
      <div className="drawn-large-head">
        <DrawnLabel {...{ kind, agent, title }} />
        {drawing && (
          <button type="button" onClick={() => (wide === null ? enlarge() : setWide(null))}>
            {wide === null ? 'Enlarge' : 'Show whole'}
          </button>
        )}
        {save && (
          <button
            type="button"
            aria-label="Save to Files"
            aria-expanded={saving}
            onClick={() => setSaving(!saving)}
          >
            Save<span className="chat-code-more"> to Files</span>
          </button>
        )}
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {saving && save?.(() => setSaving(false))}
      <div
        ref={area}
        className="drawn-large-area"
        data-kind={kind}
        // For the arrow keys.
        {...(wide === null ? {} : { tabIndex: 0, role: 'group', 'aria-label': named })}
      >
        {drawing ? (
          <DrawingFrame
            {...{ run: drawing.run, svg: drawing.svg, title: named, onSize: setFound }}
            style={
              wide === null
                ? undefined
                : { width: wide, height: (wide * size.height) / size.width, flex: 'none' }
            }
          />
        ) : (
          <EscapeContext value={escape}>{children}</EscapeContext>
        )}
      </div>
    </dialog>,
    // Where the colours of the look are.
    document.querySelector('[data-ui="bold"]') ?? document.body,
  )
}
