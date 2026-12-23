// The room's side panel: its width rules, its keys and when full screen ends. Pure: no DOM except the storage helpers.

export type PanelMode = 'open' | 'full' | 'hidden'

export const PANEL_DEFAULT = 460
export const PANEL_MIN = 300
/**
 * The chat column is never narrower than this beside the panel; without the room for it the panel is a sheet. Every
 * `main` below is the main area less the side room at both edges of the column (use-panel.ts).
 */
export const ROOM_MIN = 560
export const RESIZER = 6
/** Beside the chat the panel has room for at least this: its four tabs are whole then. With less it is a sheet. */
export const PANEL_BESIDE = 380

const WIDTH_KEY = 'score.panel.width'
/** The step a key moves the separator by; Shift makes it the bigger one. */
const STEP = 16
const BIG_STEP = 64

/** Query parameters whose change moves the person to another conversation. */
const CHAT_KEYS = ['room', 'with', 'chat', 'job', 'message', 'ref'] as const
/** The `?work=` values that open a file in the panel (`graph` and `results` open tabs of their own). */
export const VIEWER_WORK = ['workbench', 'code', 'screen', 'draft', 'file', 'typed'] as const
export function isViewerWork(work: string | null): boolean {
  return work !== null && (VIEWER_WORK as readonly string[]).includes(work)
}

/** Whether a panel with whole tabs fits beside the narrowest chat column; when it doesn't, it opens over the chat. */
export function panelFits(main: number, list: number): boolean {
  return main - list - RESIZER - ROOM_MIN >= PANEL_BESIDE
}

/** The widest panel for a main area `main` px wide, with a chat list `list` px wide (0 when hidden). */
export function panelMax(main: number, list: number): number {
  return Math.max(PANEL_MIN, main - list - RESIZER - ROOM_MIN)
}

export function clampPanel(width: number, main: number, list: number): number {
  const wanted = Number.isFinite(width) ? Math.round(width) : PANEL_DEFAULT
  return Math.min(Math.max(wanted, PANEL_MIN), panelMax(main, list))
}

/** The width after a key on the separator, or null when the key does nothing. */
export function panelKey(
  key: string,
  shift: boolean,
  width: number,
  main: number,
  list: number,
): number | null {
  const step = shift ? BIG_STEP : STEP
  switch (key) {
    // The panel sits on the right: pulling the left edge left widens it.
    case 'ArrowLeft':
      return clampPanel(width + step, main, list)
    case 'ArrowRight':
      return clampPanel(width - step, main, list)
    case 'Home':
      return PANEL_MIN
    case 'End':
      return panelMax(main, list)
    case 'Enter':
      return clampPanel(PANEL_DEFAULT, main, list)
    default:
      return null
  }
}

type Address = {
  pathname: string
  search: string
  /** The history entry (`location.key`). */ key?: string
}

/**
 * Whether going from one address to the next ends full screen (the conversation is no longer in view). `pushed`: a new
 * history entry, not an edit of the address in place.
 */
export function endsFull(from: Address, to: Address, pushed = false): boolean {
  if (from.pathname !== to.pathname) return true
  const before = new URLSearchParams(from.search)
  const after = new URLSearchParams(to.search)
  // The same address asked for again (Chats in the rail while on `/b`): the person wants the chat itself. On a file's
  // address it is the file's row pressed again, which the panel shows where it is.
  if (from.search === to.search) return from.key !== to.key && !isViewerWork(after.get('work'))
  // So does the bare address, whatever view of the panel's own the last one named (`?work=graph`).
  if (pushed && to.search === '') return true
  // A file's row names the job the panel was already showing: that is no move to another one.
  const file = isViewerWork(before.get('work')) || isViewerWork(after.get('work'))
  // An absent parameter and an empty one are the same.
  for (const key of CHAT_KEYS) {
    const [was, is] = [before.get(key) ?? '', after.get(key) ?? '']
    if (was === is || (key === 'job' && file && (was === '' || is === ''))) continue
    return true
  }
  return false
}

/** The stored width, or PANEL_DEFAULT when there is none or it is not a plain number. */
export function readPanelWidth(): number {
  try {
    const raw = localStorage.getItem(WIDTH_KEY)
    if (raw === null || !/^\d+(\.\d+)?$/.test(raw)) return PANEL_DEFAULT
    return Number(raw)
  } catch {
    // Storage can be off or full; the panel then starts at its default.
    return PANEL_DEFAULT
  }
}

export function savePanelWidth(width: number): void {
  try {
    localStorage.setItem(WIDTH_KEY, String(Math.round(width)))
  } catch {
    // The width is kept for this visit only; nothing else depends on the write.
  }
}
