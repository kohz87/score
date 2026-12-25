import type { WebSearchServiceId } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ProviderKeyRow } from '../../auth/provider-keys.ts'
import { TAVILY_ADDRESS } from '../../runtimes/score/search-services/tavily.ts'

// The search services of the person's own (RT.R3-14), and the only SQL on `search_services`. A row is there only while the
// person gave what the service needs: Tavily a key, SearXNG an address. Codex (RT.R3-30) has none: it keeps its own sign-in.

/** The services that Score asks over the network itself. */
export type SearchServiceId = Exclude<WebSearchServiceId, 'chatgpt'>
export interface SearchServiceRow {
  service: SearchServiceId
  label: string
  /** Without a slash at the end. */
  baseUrl: string
  origin: string
  local: boolean
  /** Null for a service that takes none. */
  key: ProviderKeyRow | null
}

export const SERVICE_LABELS: Readonly<Record<WebSearchServiceId, string>> = {
  tavily: 'Tavily',
  searxng: 'SearXNG on your own server',
  chatgpt: 'Codex (your ChatGPT plan)',
}
/** Where the words go when Codex searches. A yes for a session covers this and nothing else. */
export const CHATGPT_ROW = {
  service: 'chatgpt',
  label: SERVICE_LABELS.chatgpt,
  origin: 'https://chatgpt.com',
} as const
const TAVILY_ORIGIN = new URL(TAVILY_ADDRESS).origin
/** What its key is sealed for. No connection can have this id: a colon isn't allowed in one. */
export const TAVILY_KEY_AT = { id: 'web-search:tavily', origin: TAVILY_ORIGIN } as const

const Row = z.discriminatedUnion('id', [
  z.object({ id: z.literal('tavily'), key_sealed: z.string() }),
  z.object({ id: z.literal('searxng'), address: z.string(), is_local: z.literal([0, 1]) }),
])

/** The service as it can be asked now, or null while the person hasn't given what it needs. */
export function serviceRow(
  sqlite: DatabaseSync,
  service: SearchServiceId,
): SearchServiceRow | null {
  const found = sqlite.prepare('SELECT * FROM search_services WHERE id = ?').get(service)
  if (found === undefined) return null
  const row = Row.parse(found)
  const label = SERVICE_LABELS[row.id]
  if (row.id === 'searxng')
    return {
      ...{ service: row.id, label, baseUrl: row.address, origin: new URL(row.address).origin },
      ...{ local: row.is_local === 1, key: null },
    }
  return {
    ...{ service: row.id, label, baseUrl: TAVILY_ADDRESS, origin: TAVILY_ORIGIN, local: false },
    key: { ...TAVILY_KEY_AT, keySealed: row.key_sealed },
  }
}

const PUT = `INSERT INTO search_services (id, key_sealed, address, is_local, updated_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (id) DO UPDATE SET key_sealed = excluded.key_sealed, address = excluded.address,
    is_local = excluded.is_local, updated_at = excluded.updated_at`

export function saveTavilyKey(sqlite: DatabaseSync, sealed: string, now: string): void {
  sqlite.prepare(PUT).run('tavily', sealed, null, 0, now)
}
/** `address` in its one stored spelling. */
export function saveSearxng(
  sqlite: DatabaseSync,
  { address, local }: { address: string; local: boolean },
  now: string,
): void {
  sqlite.prepare(PUT).run('searxng', null, address, Number(local), now)
}
export function forgetService(sqlite: DatabaseSync, service: SearchServiceId): void {
  sqlite.prepare('DELETE FROM search_services WHERE id = ?').run(service)
}
