import type { CommandCheck } from '../../../domain/engine/command-check/types.ts'
import { coversOneCommand, UNREADABLE } from './grant-scope.ts'
import type { Covers } from './gate-rules.ts'
import { hostKeyOf } from './host-key.ts'
import { CARD_MAX_BYTES } from './limits.ts'
import type { CheckedCall, Place } from './types.ts'

// What a person sees of a call before they allow it. What can't be shown whole can't be allowed (RT-runtime.md 7.1).

export interface CardText {
  title: string
  command: string
  description: string
  /** What "for this session" covers. Null: the person is asked each time. */
  grant: string | null
}

export type Shown =
  { ok: true; text: string } | { ok: false; why: 'too_long' | 'hidden_syntax' | 'hidden_text' }

const HIDDEN =
  'Part of this call would be hidden from the person who approves it. Keep secrets and shell syntax apart, then call again.'
/** What the model is told when its call can't be shown. */
export const NOT_SHOWN_TEXT: Record<Extract<Shown, { ok: false }>['why'], string> = {
  too_long:
    'This call is too long to show a person. Write it to a file in the workspace or split it, then call again.',
  hidden_syntax: HIDDEN,
  hidden_text: HIDDEN,
}

// Controls, everything without a look of its own (bidirectional, zero-width, fillers, unassigned) and spaces that only look
// like one. Line breaks and tabs stay: they are how a command is laid out.
const UNSEEN = /(?![\n\t ])[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}\p{Z}\p{DI}\u2800]/gu

/** Writes what can't be seen as `\u{…}`. A `\u{` that was typed gets its backslash written out, so no two texts look the same. */
export function escapeUnseen(text: string): string {
  return text
    .replaceAll('\\u{', '\\u{5c}u{')
    .replace(UNSEEN, (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`)
}

/** The whole call as it is, nothing escaped or redacted: this is what goes into `shownCompletely`. */
export function callText(call: CheckedCall): string {
  switch (call.tool) {
    case 'shell':
      return call.command
    case 'web_fetch':
      return call.url
    case 'web_search':
      return call.service ? call.query : `${call.query}\nWhat it needs to know: ${call.need}`
    case 'mcp': {
      const { serverId, address, name, args } = call
      return JSON.stringify({ server: serverId, address, tool: name, arguments: args }, null, 2)
    }
    case 'read_file':
    case 'search_files':
    case 'write_file':
    case 'edit_file':
    case 'own':
      return JSON.stringify(call, null, 2)
    case 'browser':
      return browserText(call)
    case 'desktop':
      return JSON.stringify(call.action, null, 2)
  }
}

type BrowserCall = Extract<CheckedCall, { tool: 'browser' }>

/** The site as a person reads it: `mail.example`, with the scheme or port where it isn't the usual one. */
export function siteWords(site: string): string {
  const url = URL.parse(site)
  if (!url) return 'an empty page'
  return url.protocol === 'https:' ? url.host : url.origin
}

/** `target` is the page's own word: it was put on one line and in quotes when the page was read (`targetOf`). */
function browserText({ action, site }: BrowserCall): string {
  const on = `on ${siteWords(site)}`
  switch (action.do) {
    case 'open':
      return action.url
    case 'click':
      return `Click ${action.target} ${on}`
    case 'type': {
      const what = action.replaces ? 'Replace what is in' : 'Type into'
      return `${what} ${action.target} ${on}${action.enter ? ', then press Enter' : ''}:\n${action.text}`
    }
    case 'key':
      return `Press the key ${action.key} ${on}`
    case 'read':
      return `Read the page ${on}`
    case 'look':
      return `Take a picture of the page ${on}`
    case 'back':
      return `Go back a page from ${siteWords(site)}`
    case 'scroll':
      return `Scroll the page ${on} by ${action.by}`
    case 'close':
      return 'Close the browser'
  }
}

/** Where a call runs, in the words of its card. */
const WHERE: Record<Place['sandbox'], string> = {
  docker: 'in the sandbox',
  local: 'on this computer',
  desk: 'in the browser on its own screen',
  'shared-desk': 'in the shared browser, with your sign-ins',
}

function titleOf(call: CheckedCall, place: Place): string {
  switch (call.tool) {
    case 'shell':
      return place.sandbox === 'docker'
        ? 'Run a command in the sandbox'
        : 'Run a command on this computer'
    case 'web_fetch':
      return 'Open a web page'
    case 'web_search':
      return 'Search the web'
    case 'mcp':
      return 'Use a tool of an outside server'
    case 'read_file':
      return 'Read a file'
    case 'search_files':
      return 'Search the files'
    case 'write_file':
      return 'Write a file'
    case 'edit_file':
      return 'Change a file'
    case 'own':
      return "Use one of Score's tools"
    case 'desktop':
      return 'Use its Linux desktop'
    case 'browser': {
      const where =
        call.desk === 'own' ? 'in its browser' : 'in the shared browser, with your sign-ins'
      const site = siteWords(call.site)
      switch (call.action.do) {
        case 'open':
          return `Open ${site} ${where}`
        case 'click':
          return `Click on ${site} ${where}`
        case 'type':
          return `Type on ${site} ${where}`
        case 'key':
          return `Press a key on ${site} ${where}`
        case 'read':
        case 'look':
        case 'back':
        case 'scroll':
        case 'close':
          return `Use ${site} ${where}`
      }
    }
  }
}

const SERVICE = { tavily: 'Tavily', searxng: 'SearXNG', chatgpt: 'Codex' } as const

/** What “for this job” covers. A connector's tool has a list, and its own words for that (`listGrant`). */
function covered(
  call: Exclude<CheckedCall, { tool: 'mcp' }>,
  place: Place,
  reason: string,
  keys: readonly string[],
): string {
  switch (call.tool) {
    case 'shell':
      return place.sandbox === 'docker' && !coversOneCommand(keys)
        ? `Every command that is stopped for exactly the same reasons. ${reason}`
        : 'Exactly this command'
    case 'web_fetch':
      return `Every page of ${hostKeyOf(call.url) ?? 'no address'}`
    case 'web_search':
      return call.service
        ? `Every web search through ${SERVICE[call.service]} at ${call.origin}, in this job`
        : `Every web search through the connection “${call.providerId}”, in this job`
    case 'read_file':
    case 'search_files':
    case 'write_file':
    case 'edit_file':
    case 'own':
    case 'desktop':
      return 'Exactly this call'
    case 'browser': {
      const site = siteWords(call.site)
      switch (call.action.do) {
        case 'open':
          return call.desk === 'own'
            ? `Every page of ${site}, in this job, in its browser and as text`
            : `Every page of ${site}, in this job`
        case 'click':
        case 'type':
        case 'key':
          return `Every click and all typing on ${site}, in this job. Score can’t tell a harmless click from one that buys or sends.`
        case 'read':
        case 'look':
        case 'back':
        case 'scroll':
        case 'close':
          return 'Exactly this call'
      }
    }
  }
}

function coveredBy(covers: Exclude<Covers, 'once'>, usual: () => string): string {
  if (covers === 'usual') return usual()
  if (covers === 'this') return 'Exactly this command'
  return `Every command that runs ${covers.programs.map((name) => `“${name}”`).join(' and ')} and nothing else that asks, in this job`
}

/**
 * `command` is escaped but not redacted. The row and the card get the text of `shownCompletely(callText(call), …)` instead,
 * which is this one with its secrets hidden. `keys` are the warnings of the decision, for what a grant covers.
 */
export function cardText(
  call: CheckedCall,
  place: Place,
  reason: string,
  keys: readonly string[],
  covers: Covers = 'usual',
): CardText {
  // What a desk may reach is not the agent's network, and it sees no folder.
  const where =
    call.tool === 'browser'
      ? WHERE[place.sandbox]
      : `${WHERE[place.sandbox]}, network ${place.network ? 'on' : 'off'}, ${place.folder === '' ? 'no folder' : `folder ${place.folder}`}`
  const limit =
    call.tool === 'shell' ? ` It is stopped after ${call.timeoutMs / 1000} seconds.` : ''
  return {
    title: titleOf(call, place),
    command: escapeUnseen(callText(call)),
    description: escapeUnseen(`${reason}${limit}`),
    grant:
      covers === 'once' || call.tool === 'mcp'
        ? null
        : escapeUnseen(`${coveredBy(covers, () => covered(call, place, reason, keys))} (${where})`),
  }
}

const MARK = '[redacted]'
// `\u{` too: somebody could hand over a text that was escaped already.
const SYNTAX = /\$\(|[`|;&<>\n]|\\u\{/
/** Quotes inside quotes, and texts with rules of their own: the walk below can't follow these. */
const NESTED = /<<|\$[('{]|`/

/** Where the hidden parts are in the real text; null when that can't be said in exactly one way. */
export function hiddenParts(real: string, redacted: string): [number, number][] | null {
  if (real.includes(MARK)) return null
  const parts = redacted.split(MARK)
  const first = parts.shift()!
  const last = parts.pop()
  if (last === undefined) return first === real ? [] : null
  const end = real.length - last.length
  if (first.length > end || !real.startsWith(first) || !real.endsWith(last)) return null
  // Each part as early as it can be, then each as late: only one way when both agree.
  const early: number[] = []
  let at = first.length
  for (const part of parts) {
    const found = real.indexOf(part, at)
    if (found < 0 || found + part.length > end) return null
    early.push(found)
    at = found + part.length
  }
  let until = end
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const found = real.lastIndexOf(parts[i]!, until - parts[i]!.length)
    if (found !== early[i]) return null
    until = found
  }
  const hidden: [number, number][] = []
  let start = first.length
  parts.forEach((part, i) => {
    hidden.push([start, early[i]!])
    start = early[i]! + part.length
  })
  hidden.push([start, end])
  return hidden
}

/** Whether a blank between two words of the command is in one of the parts: then it hides a word, not only a value. */
function hidesWords(real: string, hidden: readonly [number, number][]): boolean {
  const blanks = hidden.some(([start, end]) => /\s/.test(real.slice(start, end)))
  if (!blanks) return false
  if (NESTED.test(real)) return true
  const isHidden = (at: number) => hidden.some(([start, end]) => at >= start && at < end)
  let quote = ''
  for (let i = 0; i < real.length; i += 1) {
    const char = real[i]!
    if (char === '\\' && quote !== "'") i += 1
    else if (quote) quote = char === quote ? '' : quote
    else if (char === '"' || char === "'") quote = char
    else if (char === '#' && (i === 0 || /[\s;&|()]/.test(real[i - 1]!))) {
      // A comment: its quotes open nothing.
      const line = real.indexOf('\n', i)
      if (line < 0) return hidden.some(([, end]) => end > i)
      i = line - 1
    } else if (/\s/.test(char) && isHidden(i)) return true
  }
  return false
}

/** `Bearer …` in a header is one value, though it has a blank. */
const SCHEME = /^(?:Basic|Bearer)\s+[\w.~+/-]+=*$/i
/** Names whose value is a program: `RESTIC_PASSWORD_COMMAND=…`, `--token-command=…`. */
const NAMES_PROGRAM = /(?:command|cmd|program|helper|script)["']?\s*[=:]\s*["']?$/i

/** Whether a hidden part of a shell command may be a command itself: `SECRET="npm publish"; $SECRET`. */
function hidesCommand(
  real: string,
  hidden: readonly [number, number][],
  check: CommandCheck | null,
): boolean {
  if (!hidden.length) return false
  if (!check || check.kind === 'blocked') return true
  if (check.kind === 'match' && check.keys.includes(UNREADABLE)) return true
  return hidden.some(([start, end]) => {
    const part = real.slice(start, end)
    return (
      (/\s/.test(part) && !SCHEME.test(part)) ||
      NAMES_PROGRAM.test(real.slice(Math.max(0, start - 64), start))
    )
  })
}

/** Programs that run the file they are given. */
const RUNS_A_FILE =
  '(?:(?:ba|z|da|k|fi)?sh|source|\\.|python[\\d.]*|node|deno|bun|tsx|ruby|perl|php|make|env|exec|sudo|nohup|time|xargs|command|chmod)'

/**
 * Whether a hidden value is the name of a file that the command runs: `TOKEN=x.sh; sh $TOKEN` (R3-2k). A path stays readable
 * in `redact`; a bare name can't be told from a key there, but here the command says what it does with it.
 */
function runsHidden(real: string, hidden: readonly [number, number][]): boolean {
  const names = new Set(
    hidden.flatMap(
      ([start]) => /(\w+)=["']?$/.exec(real.slice(Math.max(0, start - 128), start))?.[1] ?? [],
    ),
  )
  // `X=$TOKEN` hands it on under another name.
  for (const name of names)
    for (const [, next] of real.matchAll(new RegExp(`(\\w+)=["']?\\$\\{?${name}\\b`, 'g')))
      names.add(next!)
  return [...names].some((name) =>
    new RegExp(
      `(?:^|[\\s;&|({\`"'/])${RUNS_A_FILE}(?:\\s+(?:[-+]\\S+|\\w+=\\S*))*\\s+(?:<\\s*)?["']?\\$\\{?${name}\\b`,
    ).test(real),
  )
}

/**
 * The text for the card, when a person sees the whole call in it: short enough, and what the redactor hid is only values. When
 * in doubt it is refused. `check` is that of a shell command, null when there is none.
 */
export function shownCompletely(
  call: CheckedCall,
  redact: (text: string) => string,
  check: CommandCheck | null,
  /** More than a row of the approvals holds, for a card whose text is kept elsewhere (RT.CC-11). */
  maxBytes: number = CARD_MAX_BYTES,
): Shown {
  const real = callText(call)
  const redacted = redact(real)
  const text = escapeUnseen(redacted)
  // Measured as `redactBounded` cuts, so what passes is stored whole.
  if (Buffer.byteLength(text) > maxBytes) return { ok: false, why: 'too_long' }
  const hidden = hiddenParts(real, redacted)
  // The row's own redacting must find nothing more in the escaped text.
  if (!hidden || redact(text) !== text) return { ok: false, why: 'hidden_text' }
  const syntax = hidden.some(([start, end]) => {
    if (start === end) return false
    const part = real.slice(start, end)
    // One character more on both sides: `$(` may be cut by the edge.
    const around = real.slice(Math.max(0, start - 1), end + 1)
    return SYNTAX.test(part) || around.includes('$(') || escapeUnseen(part) !== part
  })
  const command = call.tool === 'shell' && hidesCommand(real, hidden, check)
  const file = call.tool === 'shell' && runsHidden(real, hidden)
  if (syntax || command || file || hidesWords(real, hidden))
    return { ok: false, why: 'hidden_syntax' }
  return { ok: true, text }
}
