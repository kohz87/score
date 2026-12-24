import {
  WebSearchChoiceSchema,
  type ModelProviderKind,
  type WebSearchChoice,
  type WebSearchConnection,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { listProviderRows, type ModelProviderRow } from '../model-providers.ts'
import { feeWords, searchFeeOf } from '../prices/search-fee.ts'

// Which connection searches the web for Score's own agents (RT.R3-13): what the person chose, and what that comes to now.

const KEY = 'webSearch.choice'
/** The kinds whose adapter has a `search` (`providers/`); a test compares the two. */
export const SEARCH_KINDS: readonly ModelProviderKind[] = ['anthropic', 'openai']

export type HasKey = (this: void, row: ModelProviderRow) => boolean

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
  { on: true; row: ModelProviderRow; model: string | null } | { on: false; problem: string }

const WHERE = 'in Settings, Connections'
const off = (problem: string): SearchNow => ({ on: false, problem })

/** What a search would go through at this moment. */
export function searchNow(sqlite: DatabaseSync, hasKey: HasKey): SearchNow {
  const choice = readChoice(sqlite)
  if (choice.use === 'off') return off(`Web search is off. A person can turn it on ${WHERE}.`)
  const rows = searchRows(sqlite, hasKey)
  if (choice.use === 'auto') {
    const [only, second] = rows
    if (!only)
      return off(
        `Web search is off: it needs a connection to Anthropic or OpenAI with a key. A person can add one ${WHERE}.`,
      )
    if (second)
      return off(
        `Web search is off: several connections can search. A person can choose one ${WHERE}.`,
      )
    return { on: true, row: only, model: null }
  }
  const row = rows.find(({ id }) => id === choice.providerId)
  return row
    ? { on: true, row, model: choice.model }
    : off(
        `Web search is off: the connection chosen for it is gone or has no usable key. A person can choose another ${WHERE}.`,
      )
}
