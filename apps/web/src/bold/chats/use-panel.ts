import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useLocation, useNavigationType, useSearchParams } from 'react-router'
import type { SideMode } from '../bold-room-types.ts'
import {
  clampPanel,
  endsFull,
  isViewerWork,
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
 * column keeps at both edges (`--col-x`) is taken off the main area: the 560px are the column's own.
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

/** The tab an address asks for: the run's graph, an open file, else the results. */
function tabFor(work: string | null): SideMode {
  if (work === 'graph') return 'graph'
  return isViewerWork(work) ? 'file' : 'results'
}

/**
 * The side panel's mode, tab and width. The width is kept per device; the mode never is. Full screen ends by itself
 * when the address moves to another conversation (panel-model `endsFull`). The panel is a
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
  const shown = useRef(tab)
  useLayoutEffect(() => {
    shown.current = tab
  }, [tab])
  /** The list a file was opened from, which closing it goes back to. */
  const [listTab, setListTab] = useState<'results' | 'files'>('results')
  const [wanted, setWanted] = useState(readPanelWidth)
  const { main, list } = useMainSize(gridRef, noList)
  const width = clampPanel(wanted, main, list)
  const sheet = narrow || !panelFits(main, list)

  /** Brings a hidden panel back; full screen stays as it is. */
  const show = useCallback(
    () => setMode((current) => (current === 'hidden' ? 'open' : current)),
    [],
  )

  /**
   * Shows a tab. Asking for the one that shows does nothing: React would keep that press and play it again after the next
   * address, and a file opened then would give way to the list.
   */
  const pick = useCallback((next: SideMode) => {
    if (next !== shown.current) setTab(next)
  }, [])

  // Another room or agent starts on its own Results: the tab, and an Elsewhere session with it, belonged to the last one.
  const workRequest = params.get('work')
  const chat = `${params.get('with') ?? ''} ${params.get('room') ?? ''}`
  const [seenChat, setSeenChat] = useState(chat)
  if (chat !== seenChat) {
    setSeenChat(chat)
    setTab(tabFor(workRequest))
    setListTab('results')
  }

  if (tab === 'files' && listTab !== 'files') setListTab('files')
  if (tab === 'results' && listTab !== 'results') setListTab('results')

  /** Counts the times an address asked for a file, so each one can take the focus. */
  const [fileAsks, setFileAsks] = useState(0)
  const askFile = () => {
    setTab('file')
    setFileAsks((count) => count + 1)
    show()
  }
  const [seenWork, setSeenWork] = useState<string | null>(null)
  if (workRequest !== seenWork) {
    setSeenWork(workRequest)
    if (isViewerWork(workRequest)) askFile()
    else if (workRequest) {
      setTab(tabFor(workRequest))
      show()
    } else if (tab === 'file') setTab(listTab)
  }

  const [seenAddress, setSeenAddress] = useState(location)
  if (
    seenAddress.key !== location.key ||
    seenAddress.pathname !== location.pathname ||
    seenAddress.search !== location.search
  ) {
    setSeenAddress(location)
    if (mode === 'full' && endsFull(seenAddress, location, pushed)) setMode('open')
    // Another file, or the open one's row pressed again while a different tab shows (the address then stays the same).
    const again = seenAddress.search === location.search
    const other = new URLSearchParams(seenAddress.search).get('file') !== params.get('file')
    if (workRequest === seenWork && isViewerWork(workRequest) && (again || other)) askFile()
  }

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
    fileAsks,
    full,
    hidden: mode === 'hidden' && !sheet,
    tab,
    setTab: pick,
    listTab,
    width,
    max: panelMax(main, list),
    setWidth,
    reset: () => setWidth(PANEL_DEFAULT),
    onKey,
    rightEdge,
  }
}
