import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { GOOGLE_CONNECTORS } from '../../../domain/connector-sign-in/google.ts'
import { wordsOf } from '../actions/words.ts'

// Which tools of connectors a turn that nobody watches may use (RT.U5-1, step C). A name that sounds like reading isn't enough
// there: what is read could be carried out in an address. So the server itself says that the tool only reads, or Score knows
// the tool; it doesn't reach for the web, and no address goes along.

/** Reading tools of Google's own servers, by host. */
const KNOWN: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    new URL(GOOGLE_CONNECTORS.gmail.url).host,
    new Set(['search_threads', 'get_thread', 'list_drafts', 'list_labels']),
  ],
  [
    new URL(GOOGLE_CONNECTORS.calendar.url).host,
    new Set(['list_events', 'get_event', 'list_calendars']),
  ],
])
const WEB =
  /^(?:webs?|websites?|webpages?|www|https?|urls?|uris?|links?|internet|online|brows(?:e|er|ing)|crawl(?:er|ing)?|scrap(?:e|er|ing))$/
const SEARCHES =
  /^(?:google|bing|duckduckgo|brave|tavily|exa|serp|serper|serpapi|searxng|perplexity|firecrawl|jina|kagi)$/
const SAYS_WEB =
  /\b(?:the|open|public|live|world wide) (?:web|internet)\b|\bweb ?(?:pages?|sites?|search|results?)\b|\bsearch engines?\b|\b(?:fetch|open|load|read|visit|retriev|get|download|scrap|crawl|brows)\w* [^.]{0,60}\b(?:urls?|uris?|web address)\b/i
const ADDRESS_NAMES =
  /^(?:url|urls|uri|uris|href|link|links|website|domain|domains|hostname|webpage)$/

const ToolSchema = z.object({
  url: z.string(),
  label: z.string(),
  description: z.string(),
  schema: z.string().transform((text): unknown => JSON.parse(text)),
  hint: z.number().nullable(),
})

/** Whether a schema has a place for an address, however deep. */
function asksAddress(schema: unknown): boolean {
  if (typeof schema !== 'object' || schema === null) return false
  return Object.entries(schema).some(([key, value]) => {
    if (key === 'format' && typeof value === 'string' && /^(?:uri|url|iri)/.test(value)) return true
    const names =
      key === 'properties' && typeof value === 'object' && value !== null ? Object.keys(value) : []
    return names.some((name) => wordsOf(name).some((word) => ADDRESS_NAMES.test(word))) || asksAddress(value) // prettier-ignore
  })
}

/** Of the tool alone: whether it may be offered. */
export function connectorReads(
  sqlite: DatabaseSync,
  { serverId, name }: { serverId: string; name: string },
): boolean {
  const row = sqlite
    .prepare(
      `SELECT s.url, s.label, t.description, t.input_schema AS schema, t.read_only_hint AS hint FROM mcp_server_tools t
       JOIN mcp_servers s ON s.id = t.server_id WHERE t.server_id = ? AND t.name = ? AND s.removed_at IS NULL`,
    )
    .get(serverId, name)
  if (row === undefined) return false
  const { url, label, description, schema, hint } = ToolSchema.parse(row)
  if (hint === 0) return false
  const host = URL.canParse(url) ? new URL(url).host : ''
  if (KNOWN.get(host)?.has(name)) return true
  if (hint !== 1) return false
  const words = [name, serverId, label].flatMap((text) => wordsOf(text))
  const web =
    words.some((word) => WEB.test(word)) ||
    [...words, ...wordsOf(host)].some((word) => SEARCHES.test(word))
  return !web && !SAYS_WEB.test(description) && !asksAddress(schema)
}

const MAIL = /(?<![\w.+%/@-])[\w.+%-]+@[\w-]+(?:\.[\w-]+)+(?![\w/?:#@-])/g
/** Endings of files that no address has. */
const FILES = String.raw`(?!(?:pdf|docx?|xlsx?|pptx?|csv|txt|png|jpe?g|json)(?![\p{L}\p{N}.-]))`
const HOST = String.raw`(?:[\p{L}\p{N}_][\p{L}\p{N}_-]*\.)+${FILES}(?:\p{L}{2,}|xn--[a-z0-9-]+)`
const NUMBERS = String.raw`(?:\d{1,3}\.){3}\d{1,3}|\[[\da-f:.]+\]|localhost`
const SCHEMES = [
  /[a-z][a-z0-9+.-]*:\s*[/\\]{2}/iu,
  /(?:^|[\s"'(<=])[/\\]{2}[^\s/\\]/u,
  /\b(?:data|javascript|mailto|file|blob):\S/iu,
]
const HOSTS = [
  /\bwww\d?\./iu,
  // With a path, a question, a port or a fragment.
  new RegExp(String.raw`(?:${HOST}|${NUMBERS})\.?(?:[/\\?#]|:\d)`, 'iu'),
  // A host as a word of its own; `from:example.com` asks a mailbox for it.
  new RegExp(String.raw`(?<![\p{L}\p{N}_:.@-])(?:${HOST}|${NUMBERS})(?![\p{L}\p{N}_@-])`, 'iu'),
]
const DECODED = 4
/** Longer than any search. What could be in it isn't looked for. */
const LONG = 2000

/** Whether it holds an address, also one that is written in another way. */
export function holdsAddress(text: string): boolean {
  if (text.length > LONG) return true
  let now = text
  for (let n = 0; n <= DECODED; n += 1) {
    const plain = now.normalize('NFKC').replace(/[\p{Cf}\p{Cc}]/gu, '').replace(/[。｡]/g, '.') // prettier-ignore
    const left = plain.replace(MAIL, ' ')
    if (SCHEMES.some((one) => one.test(plain)) || HOSTS.some((one) => one.test(left))) return true
    const next = now.replace(/(?:%[\da-f]{2})+/gi, (codes) => {
      try {
        return decodeURIComponent(codes)
      } catch {
        return codes
      }
    })
    if (next === now) return false
    now = next
  }
  // Wrapped again and again: nothing that only reads needs that.
  return true
}

const LEVELS = 20
/** Whether an address goes along with a call, in a value or in a name. */
export function carriesAddress(args: unknown, level = 0): boolean {
  if (typeof args === 'string') return holdsAddress(args)
  if (typeof args !== 'object' || args === null) return false
  if (level > LEVELS) return true
  return Object.entries(args).some(
    ([key, value]) => holdsAddress(key) || carriesAddress(value, level + 1),
  )
}
