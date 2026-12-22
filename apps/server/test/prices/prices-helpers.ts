import fc from 'fast-check'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import type { PriceRow } from '../../src/domain/prices/parse.ts'
import type { Usage } from '../../src/runtimes/score/types.ts'
import { connections, dir, migrationDir } from '../db-helpers.ts'

// Every price, model and list in these tests is made up.

export const NOW = Date.parse('2026-12-23T10:00:00.000Z')
export const iso = (ms: number) => new Date(ms).toISOString()

let migrated: Buffer | undefined
/** A database of its own at each call, so a property starts empty every time. The migrations run once per file. */
export function database(): ScoreDb {
  const path = join(mkdtempSync(join(dir, 'home-')), 'score.db')
  if (!migrated) {
    const first = openDatabase(`${path}.first`)
    migrate(first, migrationDir)
    first.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    first.close()
    migrated = readFileSync(`${path}.first`)
  }
  writeFileSync(path, migrated)
  const db = openDatabase(path)
  connections.push(db)
  return db
}

export const row = (over: Partial<PriceRow> = {}): PriceRow => ({
  provider: 'openai',
  model: 'made-up-large',
  inputUsd: 2,
  outputUsd: 8,
  cacheReadUsd: 0.2,
  cacheWriteUsd: 2.5,
  tierAboveTokens: null,
  contextTokens: 100_000,
  ...over,
})
export const usage = (over: Partial<Usage> = {}): Usage => ({
  input: 0,
  cachedInput: 0,
  cacheWrite: 0,
  output: 0,
  reasoning: 0,
  reportedUsd: null,
  ...over,
})

/** Rows as a list in the form of models.dev's api.json. */
export function listText(rows: PriceRow[], extra: Record<string, unknown> = {}): string {
  const list: Record<string, { models: Record<string, unknown> }> = {}
  for (const price of rows) {
    const { models } = (list[price.provider] ??= { models: {} })
    models[price.model] = {
      name: price.model,
      cost: {
        input: price.inputUsd,
        output: price.outputUsd,
        ...(price.cacheReadUsd === null ? {} : { cache_read: price.cacheReadUsd }),
        ...(price.cacheWriteUsd === null ? {} : { cache_write: price.cacheWriteUsd }),
        ...(price.tierAboveTokens === null
          ? {}
          : { tiers: [{ input: 1, output: 1, tier: { size: price.tierAboveTokens } }] }),
      },
      limit: price.contextTokens === null ? {} : { context: price.contextTokens, output: 10 },
    }
  }
  return JSON.stringify({ ...list, ...extra })
}

export function addProvider(
  db: ScoreDb,
  id: string,
  pricing: 'list' | 'person' | 'free' | 'none',
  options: { origin?: string; kind?: string; removed?: boolean } = {},
): void {
  const { origin = 'https://api.openai.com', kind = 'openai', removed = false } = options
  db.sqlite
    .prepare(
      `INSERT INTO model_providers (id, kind, label, base_url, origin, pricing, created_at, updated_at, removed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, kind, id, origin, origin, pricing, iso(NOW), iso(NOW), removed ? iso(NOW) : null)
}

/** Prices of whole micro-dollars, so that the exact cost can be computed in integers. */
export const microPrice = fc.integer({ min: 0, max: 1_000_000_000 }).map((n) => n / 1_000_000)
export const nullable = <T>(value: fc.Arbitrary<T>) => fc.option(value, { nil: null })
