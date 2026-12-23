import { useEffect, useRef, type RefObject } from 'react'

/** The side panel as a sheet: its refs, Escape, focus on opening and closing, and closing it when it stops being one. */
export function useRoomSheet(
  phone: boolean,
  sheetOpen: boolean,
  setSheetOpen: (open: boolean) => void,
  /** Takes Escape for a step back inside the sheet (an open file to its list); true when it did. */
  stepBack: () => boolean,
  phoneOpenRef: RefObject<HTMLButtonElement | null>,
) {
  const sideRef = useRef<HTMLElement>(null)
  const phoneCloseRef = useRef<HTMLButtonElement>(null)
  const closeSheetRef = useRef<() => void>(() => undefined)
  const stepBackRef = useRef(stepBack)

  useEffect(() => {
    if (!phone || !sheetOpen) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const dialog =
        event.target instanceof Element
          ? event.target.closest('[role="dialog"], [aria-modal="true"]')
          : null
      // The sheet itself is labelled aria-modal; a dialog *inside* it owns its own Escape.
      if (dialog && dialog !== sideRef.current) return
      event.preventDefault()
      if (!stepBackRef.current()) closeSheetRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [phone, sheetOpen])

  useEffect(() => {
    if (phone && sheetOpen) phoneCloseRef.current?.focus()
  }, [phone, sheetOpen])

  // Also when it is asked for a moment after the panel stopped being a sheet (a `?jobs=1` link landing as the widths are
  // measured): with no sheet to close, the rail would stay inert.
  useEffect(() => {
    if (!phone && sheetOpen) setSheetOpen(false)
  }, [phone, sheetOpen, setSheetOpen])

  // The shell makes the rail and tab bar inert while this is set, so it must not outlive the room.
  useEffect(() => () => setSheetOpen(false), [setSheetOpen])

  // The sheet exists only at phone widths: asked for anywhere else, nothing would be drawn and the rail would go dead.
  const openSheet = () => {
    if (phone) setSheetOpen(true)
  }

  const closeSheet = () => {
    setSheetOpen(false)
    requestAnimationFrame(() => phoneOpenRef.current?.focus())
  }

  // The sheet's Escape closes it the same way its own close button does.
  useEffect(() => {
    closeSheetRef.current = closeSheet
    stepBackRef.current = stepBack
  })

  return { sideRef, phoneCloseRef, openSheet, closeSheet }
}
