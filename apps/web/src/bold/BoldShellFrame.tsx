import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { BoldFrameContext } from '../shell/framed-paths.tsx'
import { useStreamQuery } from '../data/query-client.ts'
import { useTextScale } from '../data/text-scale.ts'
import { useMediaQuery } from '../data/use-media.ts'
import { agentsQuery, roomsQuery } from '../routes/chat/queries.ts'
import { useNeedsEverywhere } from './needs/use-needs-everywhere.ts'
import { NotificationBridge } from '../notifications/NotificationBridge.tsx'
import { UpdateBanner } from '../pwa/UpdateBanner.tsx'
import { usePreview } from '../themes/preview-context.ts'
import { useLook } from '../themes/use-look.ts'
import { BoldSearch } from './BoldSearch.tsx'
import { MoreSheet } from './shell/MoreSheet.tsx'
import { needsBadge, needsName } from './shell/needs-badge.ts'
import { NeedsPanel } from './needs/NeedsPanel.tsx'
import { useNeedsPanel } from './needs/use-needs-panel.ts'
import { ShellToolsContext } from './shell/shell-tools.ts'
import { ShellRail, ShellTabBar, type NavProps } from './shell/ShellRail.tsx'
import { useTerminalAvailable } from '../shell/TerminalButton.tsx'
import { isTerminalShortcut } from './terminal-shortcut.ts'
import { terminalBackTarget } from './BoldTerminal.tsx'
import type { BoldSheetState } from './bold-ui.ts'
import { BoldStartJob, StartJobContext, type StartJobOptions } from './BoldStartJob.tsx'
import { DeleteToast } from '../routes/chat/DeleteToast.tsx'
import { JobUndoToast } from './room/JobUndoToast.tsx'
import { HermesCheckNotice, ShellFenceNotice } from './BoldShellNotices.tsx'
import { SHARED_BROWSER_LINK } from './bold-links.ts'
import { useHomeKept } from './home/home-queries.ts'
import { PHONE, viewOf } from './bold-shell-model.ts'

export function BoldShellFrame() {
  const agents = useStreamQuery(agentsQuery).data ?? []
  const navigate = useNavigate()
  const location = useLocation()
  const view = viewOf(location.pathname)
  const phone = useMediaQuery(PHONE)
  // Decision 190: the count sits on the bell and matches its panel, so every page says when something waits anywhere.
  const needs = useNeedsEverywhere()
  const badge = needsBadge(needs.total, needs.incomplete)
  const needsLabel = needsName(needs.total, needs.incomplete)
  const panel = useNeedsPanel()
  const hasMain = Boolean(useHomeKept().data?.main)
  const systemLight = useMediaQuery('(prefers-color-scheme: light)')
  const look = useLook()
  const preview = usePreview()
  const shellRef = useRef<HTMLDivElement>(null)
  // The Customizer's frame (11.9d) has a document of its own: the colour mode it previews is on its <html>, not the
  // host's Look, and the shell must never touch the Customizer page's body or keys.
  const [previewLight, setPreviewLight] = useState<boolean | null>(null)
  // A layout effect, so the Customizer's first paint already uses the frame's mode rather than the host's Look.
  useLayoutEffect(() => {
    const html = shellRef.current?.ownerDocument.documentElement
    if (!preview || !html) return
    const read = () => setPreviewLight(html.getAttribute('data-theme') === 'light')
    read()
    const observer = new MutationObserver(read)
    observer.observe(html, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [preview])
  const scale = useTextScale()
  // The Look setting (11.9a) decides; Search's "Switch to dark/light" (11.10f) overrides it for this visit only.
  const [manualLight, setManualLight] = useState<boolean | null>(null)
  const light =
    manualLight ?? previewLight ?? (look.mode === 'system' ? systemLight : look.mode === 'light')
  const resolvedLook = light ? 'light' : 'dark'
  const rooms = useStreamQuery(roomsQuery).data?.rooms
  const frame = useMemo(() => ({ look: resolvedLook, rooms }) as const, [resolvedLook, rooms])
  const [commandOpen, setCommandOpen] = useState(false)
  // Start a job is open while the address says `?start=job` (bold-links.ts) or the room's button opened it.
  const [startOpened, setStartOpened] = useState(false)
  const startOpen = startOpened || new URLSearchParams(location.search).get('start') === 'job'
  const [startOptions, setStartOptions] = useState<StartJobOptions | undefined>()
  const openStartJob = useCallback((options?: StartJobOptions) => {
    setStartOptions(options)
    setStartOpened(true)
  }, [])
  const closeStartJob = useCallback(() => {
    setStartOpened(false)
    setStartOptions(undefined)
    const params = new URLSearchParams(location.search)
    if (params.get('start') === 'job') {
      params.delete('start')
      params.delete('recipe')
      const search = params.toString()
      void navigate(
        { pathname: location.pathname, search: search ? `?${search}` : '' },
        { replace: true },
      )
    }
  }, [location.pathname, location.search, navigate])
  const startContext = useMemo(() => ({ openStartJob }), [openStartJob])
  const [sheetOpen, setSheetOpen] = useState(false)
  const commandTrigger = useRef<HTMLElement | null>(null)
  const moreTrigger = useRef<HTMLButtonElement>(null)
  // The room fills the window: body.fit stops the page scrolling and lets the room and side panel scroll inside. Only
  // the room: Agents, Knowledge and Settings are ordinary pages, and a fixed-height frame clipped them below the fold on phones.
  // The player screen is an ordinary page, even though it belongs to Room in the navigation.
  const fit = (view === 'room' && location.pathname === '/b') || (view === 'home' && hasMain)
  useEffect(() => {
    const body = shellRef.current?.ownerDocument.body
    if (!fit || !body) return
    body.classList.add('fit')
    return () => body.classList.remove('fit')
  }, [fit])

  // Under the safe-look banner `.main` scrolls rather than the window (bold-fit.css), and it outlives the page in it:
  // a new page starts at its top. A layout effect, so a page's own jump to an anchor runs after it.
  const mainRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (mainRef.current && !location.hash) mainRef.current.scrollTop = 0
  }, [location.pathname, location.hash])

  // The More sheet exists only on a phone; it belongs to the address it was opened at.
  const [moreAt, setMoreAt] = useState<string | null>(null)
  if (moreAt !== null && (!phone || moreAt !== location.key)) setMoreAt(null)
  const openCommand = useCallback(() => {
    if (commandOpen) return
    const active = document.activeElement
    // Search can't be used behind the modal sheet: close it, and come back to More (focus inside it is going away).
    const inMore = active instanceof HTMLElement && active.closest('.bold-more') !== null
    setMoreAt(null)
    commandTrigger.current =
      !inMore &&
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement
        ? active
        : moreTrigger.current
    setCommandOpen(true)
  }, [commandOpen])
  const closeCommand = useCallback(() => {
    setCommandOpen(false)
    requestAnimationFrame(() => commandTrigger.current?.focus())
  }, [])

  useEffect(() => {
    if (preview) return
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        openCommand()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [openCommand, preview])

  // The terminal button exists only when the server offers a terminal (never when it reports it unavailable).
  const terminalOffered = useTerminalAvailable(preview)
  const onTerminal = location.pathname === '/b/terminal'
  const toggleTerminal = useCallback(() => {
    if (onTerminal) void navigate(terminalBackTarget(location.state))
    else
      void navigate('/b/terminal', {
        state: { terminalFrom: `${location.pathname}${location.search}` },
      })
  }, [onTerminal, navigate, location.state, location.pathname, location.search])
  // In the same step as the page: a key pressed right after Back must not meet the listener of the page just left.
  useLayoutEffect(() => {
    if (preview || !terminalOffered) return
    function onKeyDown(event: KeyboardEvent) {
      if (!isTerminalShortcut(event)) return
      event.preventDefault()
      toggleTerminal()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [preview, terminalOffered, toggleTerminal])

  const go = (to: string) => void navigate(to)
  const navProps: NavProps = {
    view,
    badge,
    needsLabel,
    inert: sheetOpen,
    hasMain,
    moreRef: moreTrigger,
    onGo: go,
    needsOpen: panel.open,
    onNeeds: panel.toggle,
    bellRef: panel.bell,
    moreOpen: moreAt !== null,
    onMore: () => setMoreAt(location.key),
  }
  const tools = useMemo(
    () =>
      phone
        ? null
        : {
            searchOpen: commandOpen,
            openSearch: openCommand,
            openTerminal: terminalOffered ? toggleTerminal : null,
          },
    [phone, commandOpen, openCommand, terminalOffered, toggleTerminal],
  )
  // Tool screens (the room, Knowledge's notes and editor, an open screen) and Settings, whose list stands beside the rail, keep the full
  // width; other pages sit in the centred frame.
  const wide =
    fit ||
    view === 'knowledge' ||
    location.pathname.startsWith('/b/settings') ||
    location.pathname.startsWith('/b/screen/') ||
    location.pathname === SHARED_BROWSER_LINK

  return (
    <StartJobContext value={startContext}>
      <div
        ref={shellRef}
        className="bold-shell"
        // Where it fills the window it must not scroll, but the browser moves it for a focus deep in a long list, and nothing
        // brought it back (U1-35). Not `overflow: clip`: pictures below the window would then load only once they are seen.
        onScroll={({ currentTarget: frame }) => frame.scrollTo(0, 0)}
        data-ui="bold"
        data-look={resolvedLook}
        style={{ '--scale': scale } as CSSProperties}
      >
        <div className="bold-frame" inert={commandOpen || startOpen}>
          {!phone && <ShellRail {...navProps} />}

          <main
            ref={mainRef}
            className={wide ? 'main bold-main-wide' : 'main'}
            // On a phone the panel covers the page.
            inert={phone && panel.open}
          >
            <ShellFenceNotice pathname={location.pathname} />
            <HermesCheckNotice pathname={location.pathname} />
            {!preview && <NotificationBridge />}
            {!preview && <UpdateBanner />}
            <BoldFrameContext value={frame}>
              <ShellToolsContext value={tools}>
                <Outlet context={{ sheetOpen, setSheetOpen } satisfies BoldSheetState} />
              </ShellToolsContext>
            </BoldFrameContext>
          </main>

          {/* After the page, so what looks for a card finds the chat's own first. */}
          <NeedsPanel open={panel.open} onClose={panel.close} bell={panel.bell} />

          {phone && <ShellTabBar {...navProps} />}
        </div>
        {moreAt !== null && phone && (
          <MoreSheet
            view={view}
            terminal={terminalOffered}
            onGo={go}
            onSearch={openCommand}
            onTerminal={toggleTerminal}
            onClose={() => setMoreAt(null)}
          />
        )}
        {commandOpen && (
          <BoldSearch
            agents={agents}
            light={light}
            onClose={closeCommand}
            onToggleLook={() => setManualLight(!light)}
            onResetLook={() => setManualLight(null)}
          />
        )}
        {startOpen && <BoldStartJob onClose={closeStartJob} options={startOptions} />}
        <JobUndoToast />
        {/* A message delete is undoable for a few seconds in every bold surface (room, one-to-one, thread). */}
        <DeleteToast className="bold-job-toasts bold-delete-toasts" />
      </div>
    </StartJobContext>
  )
}
