import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { guardedFetch, GuardedFetchError, TOTAL_MS } from '../../net/guarded-fetch.ts'
import { createDailyCheck } from '../daily-check.ts'
import { acceptPrices } from './accept.ts'
import { parsePriceList } from './parse.ts'
import { createPriceStore, type PriceListSource } from './store.ts'

const ORIGIN = 'https://models.dev'
const LIST_URL = `${ORIGIN}/api.json`
const DAY = 24 * 60 * 60_000

export const UNREACHABLE = "The price list couldn't be reached."
export const TOO_LARGE = 'The price list is too large.'

/**
 * The price list that comes with Score, for an installation that can't reach models.dev. The file is not there yet, because
 * it has to be a real download and nobody has made one: the lead adds it once, with the owner's OK. A missing file is normal.
 */
const BUNDLED = fileURLToPath(new URL('../../../data/prices-bundled.json', import.meta.url))
/** `list` is the content of models.dev's api.json, `fetchedAt` the day it was downloaded. */
const BundledSchema = z.object({ fetchedAt: z.iso.datetime(), list: z.unknown() })

export type PriceCheck = { ok: true } | { ok: false; reason: string }
export interface PriceJob {
  /** Call it before `start`. A bundled list that can't be used goes to `onError`. */
  loadBundled(): void
  start(): void
  /** Also works while the daily check is off. One at a time: a second caller gets the answer of the running one. */
  checkNow(): Promise<PriceCheck>
  /** Resolves when a running check has ended; nothing is written after the call. */
  stop(): Promise<void>
}

/** Keeps the price list fresh (RT-runtime.md 6.2). Never made in fake mode. */
export function createPriceJob(options: {
  db: ScoreDb
  clock?: () => number
  random?: () => number
  fetch?: typeof fetch
  onError: (error: unknown) => void
  bundledFile?: string
}): PriceJob {
  const { db, onError, clock = Date.now, random = Math.random, bundledFile = BUNDLED } = options
  const store = createPriceStore(db)
  const get = guardedFetch(
    {
      origin: ORIGIN,
      maxBytes: 20 * 1024 * 1024,
      firstByteMs: 10_000,
      idleMs: 10_000,
      // A server that sends a byte now and then would block every later check.
      totalMs: TOTAL_MS.priceList,
    },
    options.fetch,
  )
  async function download(signal: AbortSignal): Promise<string> {
    const response = await get(LIST_URL, {
      headers: { 'User-Agent': 'Score' },
      signal,
    })
    if (response.ok) return await response.text()
    await response.body?.cancel()
    throw new GuardedFetchError('network')
  }

  function judge(source: PriceListSource, text: string, at: string): PriceCheck {
    const parsed = parsePriceList(text)
    const judged = parsed.ok
      ? acceptPrices(store.listInUse(), parsed.rows, { hold: source !== 'bundled' })
      : parsed
    // A refused bundled list isn't kept: it would be judged and kept again at every start.
    if (judged.ok || source !== 'bundled') store.saveList(source, text, judged, at)
    return judged.ok ? { ok: true } : judged
  }

  async function check(signal: AbortSignal): Promise<PriceCheck> {
    let text: string
    try {
      text = await download(signal)
    } catch (error) {
      const large = error instanceof GuardedFetchError && error.code === 'too_large'
      const reason = large ? TOO_LARGE : UNREACHABLE
      if (!signal.aborted) store.noteProblem(reason)
      return { ok: false, reason }
    }
    if (signal.aborted) return { ok: false, reason: UNREACHABLE }
    return judge('models.dev', text, new Date(clock()).toISOString())
  }

  const daily = createDailyCheck<PriceCheck>({
    ...{ clock, random, onError, check, isOn: () => store.updateDaily() },
    firstMs() {
      const checkedAt = store.checkedAt()
      const age = checkedAt === null ? Infinity : clock() - checkedAt
      // A time in the future is a clock that was wrong once: it must not stop the checks.
      return age > DAY || age < 0 ? 0 : null
    },
    stopped: { ok: false, reason: UNREACHABLE },
    after: () => void store.pruneLists(clock()),
  })

  return {
    loadBundled() {
      try {
        if (!existsSync(bundledFile)) return
        const { fetchedAt, list } = BundledSchema.parse(
          JSON.parse(readFileSync(bundledFile, 'utf8')),
        )
        const inUse = store.checkedAt()
        if (inUse !== null && Date.parse(fetchedAt) <= inUse) {
          // The daily list is newer, but a price it holds may have moved before this release was made.
          if (store.priceStatus(clock()).held === 0) return
          const parsed = parsePriceList(JSON.stringify(list) ?? '')
          if (parsed.ok) store.endHeld(parsed.rows, fetchedAt)
          else onError(new Error(`The bundled price list was not used: ${parsed.reason}`))
          return
        }
        const result = judge('bundled', JSON.stringify(list) ?? '', fetchedAt)
        if (!result.ok) onError(new Error(`The bundled price list was not used: ${result.reason}`))
      } catch (error) {
        onError(error)
      }
    },
    ...daily,
  }
}
