import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import type { ModelProviderRef } from '../model-provider-ref.ts'

// How many tokens a provider itself says its models take, kept from the last list it gave. The public price list lacks new
// models for days, and models of an address that a person typed for ever.

type From = Pick<ModelProviderRef, 'id' | 'origin'>

const KeptSchema = z.object({
  /** Another address behind the same id is another provider. */
  origin: z.string(),
  windows: z.record(z.string(), z.int().positive()),
})
const keyOf = ({ id }: From) => `models.windows.${id}`

function stored(sqlite: DatabaseSync, provider: From): string | null {
  const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(keyOf(provider))
  return row === undefined ? null : z.object({ value: z.string() }).parse(row).value
}

/** Keeps what the list says, in place of what the one before it said. */
export function keepProviderWindows(
  db: ScoreDb,
  provider: From,
  models: readonly { model: string; contextTokens: number | null }[],
): void {
  const windows = Object.fromEntries(
    models.flatMap(({ model, contextTokens }) =>
      contextTokens === null ? [] : [[model, contextTokens]],
    ),
  )
  const value = JSON.stringify({ origin: provider.origin, windows })
  // Every opening of a picker asks for the list, and it is nearly always the same.
  if (stored(db.sqlite, provider) === value) return
  db.tx((sqlite) =>
    sqlite
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(keyOf(provider), value),
  )
}

/** Null when the provider never said it. */
export function providerWindow(sqlite: DatabaseSync, provider: From, model: string): number | null {
  const value = stored(sqlite, provider)
  if (value === null) return null
  const kept = KeptSchema.parse(JSON.parse(value))
  return kept.origin === provider.origin && Object.hasOwn(kept.windows, model)
    ? kept.windows[model]!
    : null
}
