import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { NeedsCards } from './BoldNeedsYou.tsx'
import { useStillPlace } from './use-still-place.ts'
import './needs-panel.css'

/** A choice made in a card, not sent yet: closing the panel must not lose it, as it must not lose typed text. */
const CHOICE = '[aria-pressed], [role="radio"], [role="checkbox"]'
const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"]'

/**
 * RT.U1-30 (owner, 2026-12-23): everything waiting for an answer, opened by the bell over the page a person is on. It is
 * not modal on a computer: a press on the page closes it. A press inside an app's frame never reaches Score, so it leaves
 * the panel open; Score doesn't guess from the lost focus, or an app could close the panel by itself.
 */
export function NeedsPanel({
  open,
  onClose,
  bell,
}: {
  open: boolean
  onClose: () => void
  bell: RefObject<HTMLButtonElement | null>
}) {
  const panel = useRef<HTMLElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  // Once something was typed or picked the cards stay mounted while the panel is closed.
  const [touched, setTouched] = useState(false)
  const [engaged, setEngaged] = useState(false)
  if (!open && engaged) setEngaged(false)
  useStillPlace(scroller, content, open)

  const wasOpen = useRef(false)
  useLayoutEffect(() => {
    if (open) {
      if (scroller.current) scroller.current.scrollTop = 0
      title.current?.focus({ preventScroll: true })
    } else if (wasOpen.current) {
      const active = document.activeElement
      if (!active || active === document.body || panel.current?.contains(active))
        bell.current?.focus({ preventScroll: true })
    }
    wasOpen.current = open
  }, [open, bell])

  // A press inside, dialogs a card opened included: React hands those to the panel wherever they are drawn.
  const inside = useRef(false)
  useEffect(() => {
    if (!open) return
    let timer = 0
    const onPress = (event: PointerEvent) => {
      const target = event.target as Node
      if (panel.current?.contains(target) || bell.current?.contains(target)) return
      inside.current = false
      // After the press has moved the focus: it stays on what was pressed, else it goes back to the bell.
      timer = window.setTimeout(() => {
        if (!inside.current) onClose()
      })
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      const here = panel.current
      const other = document.activeElement?.closest(DIALOG)
      // Something of its own is open above it (a card's menu or dialog, Search): that one closes first.
      if (!here || here.closest('[inert]') || here.querySelector('[role="menu"]')) return
      if (
        document.querySelector('dialog[open]') ||
        (other && other !== here && here.contains(other))
      )
        return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('pointerdown', onPress, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, onClose, bell])

  if (!open && !touched) return null
  return (
    <section
      ref={panel}
      className="bold-needs-panel"
      role="dialog"
      aria-labelledby="bold-needs-title"
      hidden={!open}
      data-protected={open ? 'flex' : undefined}
      onPointerDownCapture={() => {
        inside.current = true
      }}
      onInputCapture={() => setTouched(true)}
      onClickCapture={(event) => {
        if ((event.target as Element).closest(CHOICE)) setTouched(true)
      }}
      onClick={(event) => {
        // "Open chat" and "Open the run" lead to a page: the panel makes way for it.
        if ((event.target as Element).closest('a[href]')) onClose()
      }}
    >
      <div className="bold-needs-top">
        <h2 id="bold-needs-title" ref={title} tabIndex={-1}>
          Needs you
        </h2>
        <button type="button" className="btn sm ghost" onClick={onClose}>
          Close
        </button>
      </div>
      <div
        ref={scroller}
        className="bold-needs-scroll"
        // Whoever scrolled is reading, also without a pointer. Opening puts it at the top, which is no choice.
        onScroll={(event) => {
          if (event.currentTarget.scrollTop > 0) setEngaged(true)
        }}
      >
        <div
          ref={content}
          className="bold-needs-list"
          onPointerMove={() => setEngaged(true)}
          onFocus={() => setEngaged(true)}
        >
          <NeedsCards title={title} open={open} engaged={engaged} />
        </div>
      </div>
    </section>
  )
}
