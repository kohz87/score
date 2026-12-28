import type { AgentId } from './types.ts'

// Who is named with @ in a text.

function escaped(text: string, index: number): boolean {
  let slashes = 0
  while (text[--index] === '\\') slashes++
  return slashes % 2 === 1
}

function blank(text: string): string {
  // Preserve offsets (including surrogate pairs) and line endings for the later scans.
  return text.replace(/[^\r\n]/g, ' ')
}

/** The text with its code blanked out, at the same places. */
export function outsideCode(text: string): string {
  let fence: { marker: string; length: number } | null = null
  let visible = ''
  for (const match of text.matchAll(/[^\n]*(?:\n|$)/g)) {
    const line = match[0]
    if (!line) continue
    const marker = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)/u.exec(line)
    if (fence) {
      visible += blank(line)
      if (
        marker &&
        marker[1]![0] === fence.marker &&
        marker[1]!.length >= fence.length &&
        !marker[2]!.trim()
      )
        fence = null
    } else if (marker && (marker[1]![0] === '~' || !marker[2]!.includes('`'))) {
      fence = { marker: marker[1]![0]!, length: marker[1]!.length }
      visible += blank(line)
    } else {
      visible += line
    }
  }

  const ticks = [...visible.matchAll(/`+/g)]
  const nextByLength = new Map<number, number>()
  const closers = new Map<number, number>()
  for (let i = ticks.length - 1; i >= 0; i--) {
    const length = ticks[i]![0].length
    const next = nextByLength.get(length)
    if (next !== undefined) closers.set(i, next)
    nextByLength.set(length, i)
  }
  const spans: { start: number; end: number }[] = []
  for (let i = 0; i < ticks.length; i++) {
    const open = ticks[i]!
    if (escaped(visible, open.index)) continue
    // Backslashes inside a code span are literal, so they cannot escape its closer.
    const close = closers.get(i)
    if (close === undefined) continue
    const end = ticks[close]!.index + ticks[close]![0].length
    spans.push({ start: open.index, end })
    i = close
  }
  return maskSpans(visible, spans)
}

function maskSpans(text: string, spans: readonly { start: number; end: number }[]): string {
  let result = ''
  let cursor = 0
  for (const { start, end } of spans) {
    if (start < cursor) continue
    result += text.slice(cursor, start) + blank(text.slice(start, end))
    cursor = end
  }
  return result + text.slice(cursor)
}

function mentionText(text: string): string {
  const visible = outsideCode(text)
  // Include Markdown destinations and bare domain paths, as well as explicit URL schemes.
  const urls =
    /\]\(\s*(?:<[^>]*>|[^)]*)\)|(?<![\p{L}\p{N}_@])(?:[a-z][a-z0-9+.-]*:|www\.|\/\/)[^\s<>]+|(?:[\p{L}\p{N}-]+\.)+[a-z]{2,}[/?#][^\s<>]+/giu
  return maskSpans(
    visible,
    [...visible.matchAll(urls)].map((match) => ({
      start: match.index,
      end: match.index + match[0].length,
    })),
  )
}

/** Whom a text names: not in code, in links, behind a letter or behind a backslash. The one reading of it, for the page and the server. */
export function mentionsIn(text: string, known: ReadonlySet<AgentId>) {
  const mentions = new Set<AgentId>()
  const unknownMentions = new Set<string>()
  const visible = mentionText(text)
  for (const match of visible.matchAll(/@([a-z0-9][a-z0-9_-]*)/g)) {
    const before = visible.slice(Math.max(0, match.index - 2), match.index)
    const after = visible.slice(match.index + match[0].length, match.index + match[0].length + 3)
    if (
      escaped(visible, match.index) ||
      /[\p{L}\p{N}\p{M}_.+\-@/]$/u.test(before) ||
      /^[\p{L}\p{N}\p{M}_@-]/u.test(after) ||
      /^\.[\p{L}\p{N}]/u.test(after)
    )
      continue
    const id = match[1]!
    if (known.has(id)) mentions.add(id)
    else unknownMentions.add(id)
  }
  return { mentions: [...mentions], unknownMentions: [...unknownMentions] }
}
