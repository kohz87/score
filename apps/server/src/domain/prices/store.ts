import type { PersonPriceRequest, PriceStatus, PutPersonPriceRequest } from '@score/contract'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { presetOf } from '../../runtimes/score/presets.ts'
import { providerRef, type ModelProviderRef } from '../model-provider-ref.ts'
import { isOdd, type AcceptedPrices, type AcceptedRow } from './accept.ts'
import type { PriceRow } from './parse.ts'
import { providerWindow } from './provider-windows.ts'

export type PriceListSource = 'models.dev' | 'bundled'
const STALE_MS = 7 * 24 * 60 * 60_000

const UPDATE_DAILY = 'prices.updateDaily'
/** When the list in use was last found good, also when it hadn't changed: its age counts from here. */
const CHECKED_AT = 'prices.checkedAt'
const LAST_PROBLEM = 'prices.lastProblem'
/** The day (UTC) on which old lists were last deleted. */
const PRUNED_ON = 'prices.prunedOn'
/** Lists that are kept whether a call used them or not. */
export const KEPT_LISTS = 30

const VersionSchema = z.object({
  id: z.int(),
  source: z.enum(['models.dev', 'bundled']),
  sha256: z.string(),
  fetched_at: z.string(),
})
const Usd = z.number().min(0)
const RowSchema = z
  .object({
    version_id: z.int(),
    provider: z.string(),
    model: z.string(),
    input_usd: Usd,
    output_usd: Usd,
    cache_read_usd: Usd.nullable(),
    cache_write_usd: Usd.nullable(),
    tier_above_tokens: z.int().nullable(),
    context_tokens: z.int().nullable(),
    held: z.int(),
    pictures: z.int().nullable(),
  })
  .transform((row) => ({
    version: row.version_id,
    held: row.held === 1,
    row: {
      provider: row.provider,
      model: row.model,
      inputUsd: row.input_usd,
      outputUsd: row.output_usd,
      cacheReadUsd: row.cache_read_usd,
      cacheWriteUsd: row.cache_write_usd,
      tierAboveTokens: row.tier_above_tokens,
      contextTokens: row.context_tokens,
      ...(row.pictures === null ? {} : { pictures: row.pictures === 1 }),
    } satisfies PriceRow,
  }))

/** The provider's name in the price list. Null for an address a person typed: list prices are the vendor's own. */
export const priceListOf = (provider: ModelProviderRef): string | null =>
  presetOf(provider.kind, provider.origin)?.priceList ?? null

export type PriceStore = ReturnType<typeof createPriceStore>

/**
 * The only SQL on `price_versions` and `model_prices`. Versions are added and never changed, and one that a call names is never
 * deleted, so the price of a past call stays what it was. Reads open no transaction: they also run inside one.
 */
export function createPriceStore(db: ScoreDb) {
  const { sqlite } = db

  const readMeta = (key: string): string | null => {
    const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(key)
    return row === undefined ? null : z.object({ value: z.string() }).parse(row).value
  }
  const writeMeta = (key: string, value: string | null): void => {
    if (value === null) sqlite.prepare('DELETE FROM meta WHERE key = ?').run(key)
    else
      sqlite
        .prepare(
          'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        )
        .run(key, value)
  }

  const newestList = () => {
    const row = sqlite
      .prepare(
        `SELECT id, source, sha256, fetched_at FROM price_versions
         WHERE source != 'person' AND state = 'accepted' ORDER BY id DESC LIMIT 1`,
      )
      .get()
    return row === undefined ? null : VersionSchema.parse(row)
  }

  const addVersion = (source: string, sha256: string, at: string, reason: string | null): number =>
    Number(
      sqlite
        .prepare(
          'INSERT INTO price_versions (source, sha256, fetched_at, state, reason) VALUES (?, ?, ?, ?, ?)',
        )
        .run(source, sha256, at, reason === null ? 'accepted' : 'rejected', reason).lastInsertRowid,
    )

  const addRows = (version: number, rows: AcceptedRow[]): void => {
    const insert = sqlite.prepare(
      `INSERT INTO model_prices (version_id, provider, model, input_usd, output_usd, cache_read_usd,
         cache_write_usd, tier_above_tokens, context_tokens, held, pictures)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const row of rows)
      insert.run(
        version,
        row.provider,
        row.model,
        row.inputUsd,
        row.outputUsd,
        row.cacheReadUsd,
        row.cacheWriteUsd,
        row.tierAboveTokens,
        row.contextTokens,
        row.held ? 1 : 0,
        row.pictures === undefined ? null : Number(row.pictures),
      )
  }

  const personRow = (providerId: string, model: string) => {
    const row = sqlite
      .prepare(
        `SELECT p.* FROM price_versions v JOIN model_prices p ON p.version_id = v.id
         WHERE v.source = 'person' AND v.state = 'accepted' AND p.provider = ? AND p.model = ?
         ORDER BY v.id DESC LIMIT 1`,
      )
      .get(providerId, model)
    return row === undefined ? null : RowSchema.parse(row)
  }
  /** Lists from before migration 0130 say of no model whether it takes pictures. */
  const knowsPictures = (version: number): boolean =>
    sqlite
      .prepare('SELECT 1 FROM model_prices WHERE version_id = ? AND pictures IS NOT NULL LIMIT 1')
      .get(version) !== undefined
  const listRow = (listName: string, model: string) => {
    const list = newestList()
    if (!list) return null
    const row = sqlite
      .prepare('SELECT * FROM model_prices WHERE version_id = ? AND provider = ? AND model = ?')
      .get(list.id, listName, model)
    return row === undefined ? null : RowSchema.parse(row)
  }

  return {
    /** A judged list. A refused one is kept as a version with its reason and no prices; an unchanged download adds nothing. */
    saveList(source: PriceListSource, text: string, judged: AcceptedPrices, at: string): void {
      const sha256 = hash(text)
      db.tx(() => {
        if (!judged.ok) {
          addVersion(source, sha256, at, judged.reason)
          return writeMeta(LAST_PROBLEM, judged.reason)
        }
        // A bundled list ends held prices, so it counts also when its text is that of the download they came with.
        const list = newestList()
        const tellsMore =
          list?.sha256 === sha256 &&
          judged.rows.some(({ pictures }) => pictures !== undefined) &&
          !knowsPictures(list.id)
        if (source === 'bundled' || list?.sha256 !== sha256 || tellsMore)
          addRows(addVersion(source, sha256, at, null), judged.rows)
        writeMeta(CHECKED_AT, at)
        writeMeta(LAST_PROBLEM, null)
      })
    },

    /**
     * Ends held prices with a list that came with a Score release and is older than the last daily check (R2-13g). Somebody
     * looked at that list, so a price that moved as far there is real. Only where it was made after the last list whose price
     * wasn't held: an older one says nothing about the move. The rest of the list in use, and its age, stay. Answers how many ended.
     */
    endHeld(released: readonly PriceRow[], releasedAt: string): number {
      const byKey = new Map(released.map((row) => [`${row.provider}\n${row.model}`, row]))
      return db.tx(() => {
        const list = newestList()
        if (!list) return 0
        const believed = sqlite.prepare(
          `SELECT coalesce(max(CASE WHEN p.held = 0 THEN v.fetched_at END), min(v.fetched_at)) AS at
           FROM price_versions v JOIN model_prices p ON p.version_id = v.id
           WHERE v.source != 'person' AND v.state = 'accepted' AND p.provider = ? AND p.model = ?`,
        )
        let ended = 0
        const rows = sqlite
          .prepare('SELECT * FROM model_prices WHERE version_id = ?')
          .all(list.id)
          .map((value): AcceptedRow => {
            const { row, held } = RowSchema.parse(value)
            const next = byKey.get(`${row.provider}\n${row.model}`)
            if (!held || !next || !isOdd(row, next)) return { ...row, held }
            const { at } = z.object({ at: z.string() }).parse(believed.get(row.provider, row.model))
            if (Date.parse(releasedAt) <= Date.parse(at)) return { ...row, held }
            ended += 1
            return {
              ...next,
              ...(row.pictures === undefined ? {} : { pictures: row.pictures }),
              held: false,
            }
          })
        // A hash of its own, so that the next daily list is stored also when its text hasn't changed.
        const sha256 = hash(`${list.sha256} ${releasedAt}`)
        if (ended > 0) addRows(addVersion(list.source, sha256, list.fetched_at, null), rows)
        return ended
      })
    },

    /**
     * Deletes the lists no stored call names, except the newest ones and the one in use: after many refused lists that one
     * can be old. A person's prices stay. The newest version always stays, so its number is never given out again. At most
     * once a day; answers how many went.
     */
    pruneLists(now: number): number {
      const today = new Date(now).toISOString().slice(0, 10)
      if (readMeta(PRUNED_ON) === today) return 0
      return db.tx(() => {
        const old = sqlite
          .prepare(
            `SELECT id FROM price_versions WHERE source != 'person' AND id != ?
               AND id NOT IN (SELECT id FROM price_versions WHERE source != 'person' ORDER BY id DESC LIMIT ?)
               AND id NOT IN (SELECT price_version FROM model_calls WHERE price_version IS NOT NULL)`,
          )
          .all(newestList()?.id ?? 0, KEPT_LISTS)
          .map((row) => z.object({ id: z.int() }).parse(row).id)
        const prices = sqlite.prepare('DELETE FROM model_prices WHERE version_id = ?')
        const version = sqlite.prepare('DELETE FROM price_versions WHERE id = ?')
        for (const id of old) {
          prices.run(id)
          version.run(id)
        }
        writeMeta(PRUNED_ON, today)
        return old.length
      })
    },

    /** The prices of the list in use, held ones included; null when there is none. */
    listInUse(): PriceRow[] | null {
      const list = newestList()
      if (!list) return null
      return sqlite
        .prepare('SELECT * FROM model_prices WHERE version_id = ?')
        .all(list.id)
        .map((row) => RowSchema.parse(row).row)
    },

    savePersonPrice(providerId: string, body: PutPersonPriceRequest, at: string): void {
      const { model, inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd } = body
      const prices = { model, inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd }
      const sha256 = hash(JSON.stringify({ provider: providerId, ...prices }))
      const unlisted = { tierAboveTokens: null, held: false }
      db.tx(() => {
        const before = personRow(providerId, model)?.row
        const pictures = body.pictures ?? before?.pictures
        const contextTokens =
          body.contextTokens === undefined ? (before?.contextTokens ?? null) : body.contextTokens
        addRows(addVersion('person', sha256, at, null), [
          {
            ...{ provider: providerId, ...prices, ...unlisted, contextTokens },
            ...(pictures === undefined ? {} : { pictures }),
          },
        ])
      })
    },

    /** The newest price a person entered for each model of this provider, by model name. */
    personPrices(providerId: string): PersonPriceRequest[] {
      const newest = new Map<string, PersonPriceRequest>()
      const rows = sqlite
        .prepare(
          `SELECT p.* FROM price_versions v JOIN model_prices p ON p.version_id = v.id
           WHERE v.source = 'person' AND v.state = 'accepted' AND p.provider = ? ORDER BY v.id DESC`,
        )
        .all(providerId)
      for (const value of rows) {
        const { model, inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd } =
          RowSchema.parse(value).row
        if (!newest.has(model))
          newest.set(model, { model, inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd })
      }
      return [...newest.values()].sort((a, b) => (a.model < b.model ? -1 : 1))
    },

    /** The person's own price first, then the list in use. A model the newest list lacks has no price, whatever older ones say. */
    currentPrice(
      providerId: string,
      listName: string | null,
      model: string,
    ): { row: PriceRow; version: number } | null {
      const found =
        personRow(providerId, model) ?? (listName === null ? null : listRow(listName, model))
      return found && { row: found.row, version: found.version }
    },

    /** A vendor's own price in the list in use, whoever is connected. */
    listPrice: (listName: string, model: string): PriceRow | null =>
      listRow(listName, model)?.row ?? null,
    /** The newest price a person typed for a model of this name, under any endpoint. */
    typedPrice(model: string): PriceRow | null {
      const row = sqlite
        .prepare(
          `SELECT p.* FROM price_versions v JOIN model_prices p ON p.version_id = v.id
           WHERE v.source = 'person' AND v.state = 'accepted' AND p.model = ? ORDER BY v.id DESC LIMIT 1`,
        )
        .get(model)
      return row === undefined ? null : RowSchema.parse(row).row
    },

    /** How many tokens the model takes, as a person typed it. */
    typedWindow: (providerId: string, model: string): number | null =>
      personRow(providerId, model)?.row.contextTokens ?? null,

    /**
     * How many tokens the model takes: by the price list, else by the provider's own list, else by the person's word; null when
     * none says it. Never a guess: compaction counts on it.
     */
    windowOf(providerId: string, model: string): number | null {
      const provider = providerRef(sqlite, providerId)
      if (!provider) return null
      const listName = priceListOf(provider)
      const listed = listName === null ? null : listRow(listName, model)?.row.contextTokens
      return (
        listed ?? providerWindow(sqlite, provider, model) ?? this.typedWindow(providerId, model)
      )
    },

    /** Whether the model takes pictures: the person's word first, then the list's. Not known is no. */
    takesPictures(providerId: string, model: string): boolean {
      const said = personRow(providerId, model)?.row.pictures
      if (said !== undefined) return said
      const provider = providerRef(sqlite, providerId)
      const listName = provider && priceListOf(provider)
      return listName !== null && listRow(listName, model)?.row.pictures === true
    },

    priceStatus(now: number): PriceStatus {
      const list = newestList()
      const fetchedAt = list && (readMeta(CHECKED_AT) ?? list.fetched_at)
      const held = list
        ? sqlite
            .prepare('SELECT count(*) AS n FROM model_prices WHERE version_id = ? AND held = 1')
            .get(list.id)
        : { n: 0 }
      return {
        updateDaily: this.updateDaily(),
        source: list?.source ?? 'none',
        fetchedAt,
        // Without a list there is no date to count from: `fetchedAt: null` says it.
        stale: fetchedAt !== null && now - Date.parse(fetchedAt) > STALE_MS,
        held: z.object({ n: z.int() }).parse(held).n,
        lastProblem: readMeta(LAST_PROBLEM),
      }
    },

    updateDaily: (): boolean => readMeta(UPDATE_DAILY) !== 'false',
    setUpdateDaily: (on: boolean): void => writeMeta(UPDATE_DAILY, String(on)),
    checkedAt: (): number | null => {
      const at = readMeta(CHECKED_AT)
      return at === null ? null : Date.parse(at)
    },
    /** One of Score's own sentences, for a check that brought no list to judge. */
    noteProblem: (reason: string): void => writeMeta(LAST_PROBLEM, reason),
  }
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex')
