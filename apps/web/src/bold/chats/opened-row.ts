// Which row, chip or name an open file was opened from, and the focus that goes back there. DOM only.

/** The row or chip the open file was opened from; closing the file returns focus to it. */
let lastOpenedRow: string | null = null
export function rememberOpenedRow(key: string | null): void {
  lastOpenedRow = key
}
/** Going back to the list from a file opened in the chat: its row in the list, not the chip. */
export function rememberListRow(): void {
  lastOpenedRow = lastOpenedRow?.replace(/^chip:/, '') ?? null
}
function openedRow(): HTMLElement | null {
  const rows = document.querySelectorAll<HTMLElement>('[data-files-row]')
  return [...rows].find((row) => row.dataset.filesRow === lastOpenedRow) ?? null
}

/**
 * Focus the opened row once it can take it: the file's unmount (a router transition) and a chat that stops being inert
 * land a variable number of frames after the close, so one try is a race. Retries each frame. A row
 * that is gone, or out of sight with a hidden panel, leaves it to `fallback`'s element, tried the same way.
 */
export function focusOpenedRowSoon(
  fallback: () => HTMLElement | null | undefined,
  frames = 30,
): void {
  const attempt = (left: number) => {
    const row = lastOpenedRow === null ? null : openedRow()
    const waiting = lastOpenedRow !== null && !row && left > 0
    if (!waiting) {
      const target = row && !row.closest('[hidden]') ? row : fallback()
      target?.focus()
      if (!target || document.activeElement === target || left <= -frames) return
    }
    requestAnimationFrame(() => attempt(left - 1))
  }
  requestAnimationFrame(() => attempt(frames))
}
