// The room's side panel: its width rules, its keys and when full screen ends. Pure: no DOM except the storage helpers.

export type PanelMode = 'open' | 'full' | 'hidden'

export const PANEL_DEFAULT = 460
export const PANEL_MIN = 300
export const ROOM_MIN = 320
export const RESIZER = 6

const WIDTH_KEY = 'score.panel.width'
/** The step a key moves the separator by; Shift makes it the bigger one. */
const STEP = 16
const BIG_STEP = 64
/** The room keeps at least this much beside the panel's own 420px margin (prototype rule). */
const PANEL_GAP = 420

/** Query parameters whose change moves the person to another conversation. */
const CHAT_KEYS = ['room', 'with', 'chat', 'job', 'message', 'ref'] as const
/** Views that hide the conversation when they open: changing to one of them ends full screen. */
const FULL_WORKS: readonly string[] = ['workbench', 'code', 'screen', 'draft']

/** The widest panel for a main area `main` px wide, with a chat list `list` px wide (0 when hidden). */
export function panelMax(main: number, list: number): number {
  return Math.max(PANEL_MIN, Math.min(main - PANEL_GAP, main - list - RESIZER - ROOM_MIN))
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

type Address = { pathname: string; search: string }

/** Whether going from one address to the next ends full screen (the conversation is no longer in view). */
export function endsFull(from: Address, to: Address): boolean {
  if (from.pathname !== to.pathname) return true
  const before = new URLSearchParams(from.search)
  const after = new URLSearchParams(to.search)
  // An absent parameter and an empty one are the same.
  for (const key of CHAT_KEYS) {
    if ((before.get(key) ?? '') !== (after.get(key) ?? '')) return true
  }
  const work = after.get('work') ?? ''
  if ((before.get('work') ?? '') !== work && FULL_WORKS.includes(work)) return true
  if ((before.get('file') ?? '') !== (after.get('file') ?? '') && FULL_WORKS.includes(work))
    return true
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
