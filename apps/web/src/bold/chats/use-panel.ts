import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { useLocation, useNavigationType, useSearchParams } from 'react-router'
import type { SideMode } from '../bold-room-types.ts'
import {
  clampPanel,
  endsFull,
  PANEL_DEFAULT,
  panelFits,
  panelKey,
  panelMax,
  readPanelWidth,
  savePanelWidth,
  type PanelMode,
} from './panel-model.ts'

/** The list, the rail and the chat column's side room (space.css) until they are measured. */
const LIST_WIDTH = 280
const WITH_LIST = { rail: 88, side: 40 }
const WITHOUT_LIST = { rail: 76, side: 24 }

/**
 * The main area and the chat list as they are on screen, so the panel's limits follow the window. The side room the chat
 * column keeps at both edges (`--col-x`) is taken off the main area: the 640px are the column's own.
 */
function useMainSize(gridRef: RefObject<HTMLDivElement | null>, noList: boolean) {
  const guess = noList ? WITHOUT_LIST : WITH_LIST
  const [size, setSize] = useState({ main: 0, list: 0 })
  // Before the first paint: the widths decide between a panel beside the chat and one over it.
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (!grid || typeof ResizeObserver !== 'function') return
    const list = noList ? null : grid.querySelector<HTMLElement>('.bold-chat-list')
    const measure = () =>
      setSize((current) => {
        const css = parseFloat(getComputedStyle(grid).getPropertyValue('--col-x'))
        const main = grid.clientWidth - 2 * (Number.isFinite(css) ? css : guess.side)
        // A list hidden by full screen measures 0: its width from before still counts.
        const width = list?.offsetWidth || current.list
        return current.main === main && current.list === width ? current : { main, list: width }
      })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    if (list) observer.observe(list)
    return () => observer.disconnect()
  }, [gridRef, guess, noList])
  return {
    main: size.main || window.innerWidth - guess.rail - 2 * guess.side,
    list: noList ? 0 : size.list || LIST_WIDTH,
  }
}

/**
 * The side panel's mode, tab and width. The width is kept per device; the mode never is. Full screen ends by itself
 * when the address moves to another conversation or a view that lies over it (panel-model `endsFull`). The panel is a
 * sheet over the chat at the narrow widths, and wherever it and a readable chat column don't both fit.
 */
export function usePanel({
  narrow,
  noList,
  gridRef,
  setSheetOpen,
}: {
  /** The window is at a width where the panel is always a sheet. */
  narrow: boolean
  noList: boolean
  gridRef: RefObject<HTMLDivElement | null>
  setSheetOpen: (open: boolean) => void
}) {
  const location = useLocation()
  const pushed = useNavigationType() === 'PUSH'
  const [params] = useSearchParams()
  const [mode, setMode] = useState<PanelMode>('open')
  const [tab, setTab] = useState<SideMode>('results')
  const [wanted, setWanted] = useState(readPanelWidth)
  const { main, list } = useMainSize(gridRef, noList)
  const width = clampPanel(wanted, main, list)
  const sheet = narrow || !panelFits(main, list)

  /** Brings a hidden panel back; full screen stays as it is. */
  const show = useCallback(
    () => setMode((current) => (current === 'hidden' ? 'open' : current)),
    [],
  )

  // Another room or agent starts on its own Results: the tab, and an Elsewhere session with it, belonged to the last one.
  const workRequest = params.get('work')
  const chat = `${params.get('with') ?? ''} ${params.get('room') ?? ''}`
  const [seenChat, setSeenChat] = useState(chat)
  if (chat !== seenChat) {
    setSeenChat(chat)
    setTab(workRequest === 'graph' ? 'graph' : 'results')
  }

  // `?work=graph` opens the Graph tab; every other `?work=` (results, or a viewer address) opens Results, where the
  // viewer's rows are, so closing it can give focus back to one.
  const [seenWork, setSeenWork] = useState<string | null>(null)
  if (workRequest !== seenWork) {
    setSeenWork(workRequest)
    if (workRequest) {
      setTab(workRequest === 'graph' ? 'graph' : 'results')
      show()
    }
  }

  const [seenAddress, setSeenAddress] = useState(location)
  if (
    seenAddress.key !== location.key ||
    seenAddress.pathname !== location.pathname ||
    seenAddress.search !== location.search
  ) {
    setSeenAddress(location)
    if (mode === 'full' && endsFull(seenAddress, location, pushed)) setMode('open')
  }
  // A viewer already open behind full screen: nothing in the address would change to end it.
  const leaveFull = useCallback(
    () => setMode((current) => (current === 'full' ? 'open' : current)),
    [],
  )

  // At the sheet's widths full screen does not exist: it becomes the sheet.
  const [crossings, setCrossings] = useState(0)
  if (sheet && mode === 'full') {
    setMode('open')
    setCrossings((count) => count + 1)
  }
  useEffect(() => {
    if (crossings) setSheetOpen(true)
  }, [crossings, setSheetOpen])

  const full = mode === 'full' && !sheet
  useEffect(() => {
    if (!full) return
    // On the window, so whatever listens on the document has had the key first.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const inside = event.target instanceof Element ? event.target : null
      if (inside?.closest('[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"]'))
        return
      const open = document.querySelectorAll(
        'dialog[open], [role="dialog"], [role="menu"], [aria-modal="true"]',
      )
      // One inside the hidden room or list is not on screen: it has no claim on the key.
      if ([...open].some((element) => !element.closest('[hidden]'))) return
      event.preventDefault()
      setMode('open')
      requestAnimationFrame(() =>
        gridRef.current?.querySelector<HTMLElement>('.bold-panel-full')?.focus(),
      )
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [full, gridRef])

  const setWidth = useCallback(
    (next: number) => {
      const clamped = clampPanel(next, main, list)
      setWanted(clamped)
      savePanelWidth(clamped)
    },
    [list, main],
  )
  const onKey = (key: string, shift: boolean) => {
    const next = panelKey(key, shift, width, main, list)
    if (next === null) return false
    setWidth(next)
    return true
  }
  const rightEdge = useCallback(
    () => gridRef.current?.getBoundingClientRect().right ?? 0,
    [gridRef],
  )

  return {
    sheet,
    mode,
    setMode,
    show,
    leaveFull,
    full,
    hidden: mode === 'hidden' && !sheet,
    tab,
    setTab,
    width,
    max: panelMax(main, list),
    setWidth,
    reset: () => setWidth(PANEL_DEFAULT),
    onKey,
    rightEdge,
  }
}
