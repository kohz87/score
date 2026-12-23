import { useCallback, useEffect, type RefObject } from 'react'
import { useSearchParams } from 'react-router'
import { goToNearestCard } from '../room/needs-jump-dom.ts'
import { focusOpenedRowSoon, rememberListRow } from './FilesResults.tsx'
import { viewerClosedSearch } from './files-model.ts'
import { isViewerWork, type PanelMode } from './panel-model.ts'

/** Without a row to return to: the panel's current tab. */
const currentTab = () =>
  document.querySelector<HTMLElement>('#bold-side-panel [role="tab"][tabindex="0"]')

/** Runs once what the state change shows (a sheet, the room) is drawn. */
const afterDrawn = (run: () => unknown) =>
  requestAnimationFrame(() => requestAnimationFrame(() => run()))

/**
 * The file the address names (`?work=`, `?file=`), open in the panel's File tab: opening it brings the panel (over the
 * chat, the sheet) and the focus; closing it goes back to the list, or with the sheet to the chat.
 */
export function useOpenFile({
  shown,
  asks,
  sheet,
  setSheetOpen,
  setMode,
  opener,
}: {
  /** The File tab is the one that shows. */
  shown: boolean
  /** Goes up each time an address asks for a file (use-panel). */
  asks: number
  sheet: boolean
  setSheetOpen: (open: boolean) => void
  setMode: (mode: PanelMode) => void
  /** The head's button that opens the sheet. */
  opener: RefObject<HTMLButtonElement | null>
}) {
  const [params, setParams] = useSearchParams()
  const open = isViewerWork(params.get('work'))

  useEffect(() => {
    if (shown && sheet) setSheetOpen(true)
  }, [asks, sheet, setSheetOpen, shown])
  useEffect(() => {
    if (asks === 0) return
    const focusBack = () => {
      const back = document.querySelector<HTMLElement>('.bold-file-back')
      back?.focus()
      return back !== null && document.activeElement === back
    }
    // At once, so an Escape pressed right after the click is the file's; under a sheet still opening, once it is drawn.
    if (!focusBack()) afterDrawn(focusBack)
  }, [asks])

  const drop = useCallback(
    () => setParams(viewerClosedSearch(params), { replace: true }),
    [params, setParams],
  )
  const toList = useCallback(() => {
    drop()
    rememberListRow()
    focusOpenedRowSoon(currentTab)
  }, [drop])

  return {
    open,
    toList,
    /** Escape in the sheet: from a file to the list first. */
    stepBack: () => {
      if (!shown) return false
      toList()
      return true
    },
    /** The sheet closes on the chat: focus goes to the chip the file was opened from, else to the head's button. */
    closeWithSheet: () => {
      drop()
      setSheetOpen(false)
      focusOpenedRowSoon(() => opener.current)
    },
    /** To the cards that wait in the chat under the file. */
    toCards: () => {
      drop()
      setSheetOpen(false)
      setMode('open')
      afterDrawn(() => void goToNearestCard())
    },
  }
}
