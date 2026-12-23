import { fenceReader } from '@score/contract'

/** Bullet characters agents (and messaging apps) use for lists that Markdown doesn't treat as list markers. */
const BULLET = /^([ \t]*)[•◦▪▫‣⁃●○■□·∙]\s+/

/**
 * Turns "• item" lines into Markdown list items so a reply written with bullet characters shows as a list, not one run-on
 * paragraph (owner report 2026-10-11). Indentation is kept, so "  • sub-item" nests. Fenced code is left byte for byte, in
 * lists and quotes too: it is copied and saved from what is drawn (RT.U1-24b).
 */
export function normalizeBullets(text: string): string {
  if (!/[•◦▪▫‣⁃●○■□·∙]/.test(text)) return text
  const { inside, read } = fenceReader()
  return text
    .split('\n')
    .map((line) => {
      const shown = inside(line) ? line : line.replace(BULLET, '$1- ')
      read(shown.replace(/\r$/, ''))
      return shown
    })
    .join('\n')
}
