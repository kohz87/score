import {
  WebSearchChoiceSchema,
  type ModelProviderKind,
  type WebSearchChoice,
  type WebSearchConnection,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { ProviderKeyRow } from '../../auth/provider-keys.ts'
import { listProviderRows, type ModelProviderRow } from '../model-providers.ts'
import { feeWords, searchFeeOf, serviceFeeWords } from '../prices/search-fee.ts'
import {
  CHATGPT_ROW,
  SERVICE_LABELS,
  serviceRow,
  type SearchServiceId,
  type SearchServiceRow,
} from './services.ts'

// What searches the web for Score's own agents (RT.R3-13, RT.R3-14, RT.R3-30), a connection to a model's provider, a search
// service or Codex: what the person chose, and what that comes to now.

const KEY = 'webSearch.choice'
/** The kinds whose adapter has a `search` (`providers/`); a test compares the two. */
export const SEARCH_KINDS: readonly ModelProviderKind[] = ['anthropic', 'openai']

export type HasKey = (this: void, row: ProviderKeyRow) => boolean

/** What was never chosen, or can't be read, is `auto`. */
export function readChoice(sqlite: DatabaseSync): WebSearchChoice {
  const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(KEY)
  try {
    return WebSearchChoiceSchema.parse(JSON.parse(String(row?.['value'])))
  } catch {
    return { use: 'auto' }
  }
}

export function writeChoice(sqlite: DatabaseSync, choice: WebSearchChoice): void {
  sqlite
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    )
    .run(KEY, JSON.stringify(choice))
}

/** The connections that can search: their kind has a search of its own, and a key is there. */
export const searchRows = (sqlite: DatabaseSync, hasKey: HasKey): ModelProviderRow[] =>
  listProviderRows(sqlite).filter((row) => SEARCH_KINDS.includes(row.kind) && hasKey(row))

export const connectionOf = (row: ModelProviderRow): WebSearchConnection => ({
  id: row.id,
  label: row.label,
  cost: feeWords(searchFeeOf(row)),
})

export type SearchNow =
  /** `model` null: the cheapest one. */
  | { on: true; by: 'model'; row: ModelProviderRow; model: string | null }
  /** No model is asked. */
  | { on: true; by: 'service'; row: SearchServiceRow }
  /** Codex. Whether it can is asked when it searches: that takes a look at the program, which the database can't tell. */
  | { on: true; by: 'program'; row: typeof CHATGPT_ROW }
  | { on: false; problem: string }

/** Whoever searches now, for a person: its name, and what a search costs there. */
export const whoSearches = (now: Extract<SearchNow, { on: true }>): WebSearchConnection =>
  now.by === 'model'
    ? connectionOf(now.row)
    : { id: now.row.service, label: now.row.label, cost: serviceFeeWords(now.row.service) }

const WHERE = 'in Settings, Connections'
const off = (problem: string): SearchNow => ({ on: false, problem })
const LACKS: Readonly<Record<SearchServiceId, string>> = {
  tavily: 'has no usable key',
  searxng: 'has no address',
}

/** The service with all it needs, or null. */
export function usableService(
  sqlite: DatabaseSync,
  hasKey: HasKey,
  service: SearchServiceId,
): SearchServiceRow | null {
  const row = serviceRow(sqlite, service)
  return row && (row.key === null || hasKey(row.key)) ? row : null
}

/** What a search would go through at this moment. */
export function searchNow(sqlite: DatabaseSync, hasKey: HasKey): SearchNow {
  const choice = readChoice(sqlite)
  if (choice.use === 'off') return off(`Web search is off. A person can turn it on ${WHERE}.`)
  if (choice.use === 'service') {
    const { service } = choice
    if (service === 'chatgpt') return { on: true, by: 'program', row: CHATGPT_ROW }
    const row = usableService(sqlite, hasKey, service)
    if (row) return { on: true, by: 'service', row }
    const why = `${SERVICE_LABELS[service]} was chosen for it and ${LACKS[service]}`
    return off(`Web search is off: ${why}. A person can change that ${WHERE}.`)
  }
  const rows = searchRows(sqlite, hasKey)
  if (choice.use === 'auto') {
    const [only, second] = rows
    if (!only)
      return off(
        `Web search is off: it needs a connection to Anthropic or OpenAI with a key, or a search service. A person can add one ${WHERE}.`,
      )
    if (second)
      return off(
        `Web search is off: several connections can search. A person can choose one ${WHERE}.`,
      )
    return { on: true, by: 'model', row: only, model: null }
  }
  const row = rows.find(({ id }) => id === choice.providerId)
  return row
    ? { on: true, by: 'model', row, model: choice.model }
    : off(
        `Web search is off: the connection chosen for it is gone or has no usable key. A person can choose another ${WHERE}.`,
      )
}
