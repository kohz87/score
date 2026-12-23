import { hasKeyBody, spansOfSecrets, withoutKnownSecrets } from './redact.ts'

// What Score's own agents read and what their transcript keeps is the real text, minus keys (RT-runtime.md 8.1). `redact`
// also hides any value after a name such as `token`, which is right for chat and logs but would turn `const token = next()`
// into something an agent then writes back to a file. So this one goes by the keys Score holds and by strict shapes only.

const REDACTED = '[redacted]'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Whether the text after `sk-` is random. Words with hyphens are not, also with a year or a version among them. */
function randomBody(body: string): boolean {
  if (hasKeyBody(body) || UUID.test(body)) return true
  // Base64url with a `-` or `_` in every run: both cases, and digits in the middle of letters more than once.
  return /[a-z]/.test(body) && /[A-Z]/.test(body) && (body.match(/\d[A-Za-z]/g)?.length ?? 0) >= 2
}
/**
 * A UUID, or nothing but hex digits. After a letter this is the id of a `task-…` or `disk-…`, not a key. A real key of that
 * shape glued to a word stays readable: chosen over breaking ids in what an agent reads and writes back (invariant R2-2k).
 */
const PLAIN_ID = new RegExp(`^(?:[0-9a-f]+|${UUID.source})$`, 'i')
/** Score's own tokens: 32 random bytes in base64url. Without both cases it is a name, such as a table's. */
const bothCases = (body: string) => /[a-z]/.test(body) && /[A-Z]/.test(body)

// No word boundary before a prefix: a key glued to other text is still a key. The lengths are those of real keys.
function withoutShapes(text: string): string {
  return text
    .replace(/(?<=([A-Za-z])?)sk-([A-Za-z0-9_-]{32,})/g, (match, letter, body: string) =>
      randomBody(body) && !(letter && PLAIN_ID.test(body)) ? REDACTED : match,
    )
    .replace(/(?:scm|orc|xtc)_([A-Za-z0-9_-]{43,})/g, (match, body: string) =>
      bothCases(body.slice(0, 43)) ? REDACTED : match,
    )
    .replace(/ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82}/g, REDACTED)
    .replace(/AIza[A-Za-z0-9_-]{35}|xai-[A-Za-z0-9]{40,}|AKIA[A-Z0-9]{16}/g, REDACTED)
}

const BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g
const END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g
const END_HERE = new RegExp(END.source, 'y')
/**
 * What stands between two lines of a key: line ends, quotes, indents, line numbers and diff signs. Line ends, tabs and quotes
 * also escaped, with one more round of backslashes for each JSON text the key was put into.
 */
const BETWEEN = /(?:\\+[nrt"'`]|[\s"'`,+>|]|\d{1,7}(?:[\t→]|\\+t|[:|] ?)|-(?=[^-]|-----END))*/y
const HEADER = /(?:Proc-Type|DEK-Info|Version|Comment|Hash): ?/y
/** Also the next marker: without it, many of them on one line would each read the line to its end. */
const HEADER_END = /[\r\n\\"']|-----(?:BEGIN|END) /g
const RUN = /[A-Za-z0-9+/]+={0,2}/y
/** Every line of a key but its last has 64 characters or more. No word is this long. */
const FULL_LINE = 40
/** A last line without its END, told from a word that follows the key. */
const shortLine = (run: string) =>
  run.length >= 16 && /\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run)

function at(pattern: RegExp, text: string, from: number): number {
  pattern.lastIndex = from
  return pattern.test(text) ? pattern.lastIndex : -1
}

function endOfHeader(text: string, from: number): number {
  const value = at(HEADER, text, from)
  if (value < 0) return -1
  HEADER_END.lastIndex = value
  return HEADER_END.exec(text)?.index ?? text.length
}

/**
 * Where the key that begins before `from` ends, or -1 when no key text follows (only the marker is mentioned). `open`: it was
 * followed to the end of the text, so more text could make it longer.
 */
function endOfKey(text: string, from: number): { end: number; open: boolean } {
  let end = -1
  let open = false
  let position = from
  for (;;) {
    const next = at(BETWEEN, text, position)
    const header = endOfHeader(text, next)
    if (header >= 0) {
      position = header
      continue
    }
    const run = at(RUN, text, next)
    if (run < 0) {
      open = next >= text.length
      break
    }
    const after = at(BETWEEN, text, run)
    const last = after >= text.length || at(END_HERE, text, after) >= 0
    const short = end >= 0 && shortLine(text.slice(next, run))
    if (run - next < FULL_LINE && !last && !short) break
    end = run
    position = run
  }
  if (end < 0) return { end, open }
  const closing = at(END_HERE, text, at(BETWEEN, text, end))
  return { end: closing >= 0 ? closing : end, open }
}

/** Where the lines of key text right before an END marker start: the tail of a key file has no BEGIN. */
function startOfTail(whole: string, marker: number): number {
  if (marker === 0) return 0
  // No line of a key holds a `-`, so nothing before the last one counts. With many markers on one line, each would read the
  // line from its start.
  const from = whole.lastIndexOf('-', marker - 1) + 1
  const text = whole.slice(from, marker)
  let start = text.length
  let position = start
  let full = false
  while (position > 0) {
    const lineEnd = text[position - 1] === '\n' ? position - 1 : position
    const lineStart = text.lastIndexOf('\n', lineEnd - 1) + 1
    const line = text.slice(lineStart, lineEnd).trim()
    if (lineStart === 0 && from > 0) break
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(line)) break
    // Only the last line of a key is short, and the first one when the text starts in the middle of it.
    if (line.length < FULL_LINE && start !== text.length && lineStart > 0) break
    full ||= line.length >= FULL_LINE
    start = lineStart
    position = lineStart
  }
  return full ? from + start : marker
}

function withoutPrivateKeys(text: string): string {
  if (!text.includes('PRIVATE KEY')) return text
  let result = ''
  let copied = 0
  for (const begin of text.matchAll(BEGIN)) {
    if (begin.index < copied) continue
    const { end } = endOfKey(text, begin.index + begin[0].length)
    if (end < 0) continue
    result += text.slice(copied, begin.index) + REDACTED
    copied = end
  }
  const headless = result + text.slice(copied)
  result = ''
  copied = 0
  for (const end of headless.matchAll(END)) {
    const start = Math.max(copied, startOfTail(headless, end.index))
    if (start === end.index) continue
    result += headless.slice(copied, start) + REDACTED
    copied = end.index + end[0].length
  }
  return result + headless.slice(copied)
}

/**
 * Removes every key Score holds and everything shaped like one; all other text stays byte for byte. Give it the whole text
 * and cut afterwards: half a key has no shape.
 */
export function redactKeys(text: string): string {
  return withoutShapes(withoutPrivateKeys(withoutKnownSecrets(text)))
}

/**
 * How much of a text that goes on can be read by itself: no key, whole or only begun, lies across the place this gives, a line's
 * start or the end. `lines`: whole ones, each with its `\n`. So `redactKeys` finds in the two parts what it finds in the whole.
 */
export function keySafeCut(lines: string): number {
  const spans = spansOfSecrets(lines)
  if (lines.includes('PRIVATE KEY')) {
    for (const begin of lines.matchAll(BEGIN)) {
      const { end, open } = endOfKey(lines, begin.index + begin[0].length)
      if (open || end >= 0) spans.push([begin.index, open ? Infinity : end])
    }
    for (const end of lines.matchAll(END))
      spans.push([startOfTail(lines, end.index), end.index + end[0].length])
  }
  // An END could come next, and these lines would be its key.
  spans.push([startOfTail(lines, lines.length), Infinity])
  let cut = lines.length
  spans.sort((a, b) => b[0] - a[0])
  for (const [start, end] of spans)
    if (start < cut && cut < end) cut = start === 0 ? 0 : lines.lastIndexOf('\n', start - 1) + 1
  return cut
}

/** Every text in plain data, one by one. The names of fields are somebody's words too. */
function eachText(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (typeof value !== 'object' || value === null) return value
  if (Array.isArray(value)) return value.map((item) => eachText(item, change))
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [change(name), eachText(item, change)]),
  )
}

/** `redactKeys` for plain data. Before it is written as JSON: a key with a `"` or a `\` is escaped there and no longer found. */
export const valueWithoutKeys = (value: unknown): unknown => eachText(value, redactKeys)
export const jsonWithoutKeys = (value: unknown): string => JSON.stringify(valueWithoutKeys(value))

/** Whether the JSON of the value would show a key that no redactor finds in it. */
export const hidesKeyInJson = (value: unknown): boolean =>
  withoutKnownSecrets(JSON.stringify(value)) !==
  JSON.stringify(eachText(value, withoutKnownSecrets))
