import { APP_FILE_MAX, type AppUpdates as Status } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { createDailyCheck } from '../daily-check.ts'
import type { FetchedApps } from './app-file.ts'
import { GuardedFetchError } from '../../net/guarded-fetch.ts'
import { APP_KEY } from './key.ts'
import { keptApps } from './kept.ts'
import { releasesOf, type ReleasedApp } from './releases.ts'
import { signedApp } from './signed-app.ts'

const MINUTE = 60_000

export const SAID = {
  unreached: 'Couldn’t reach GitHub.',
  unreadable: 'Couldn’t read GitHub’s answer.',
  strange: 'The newest app on GitHub doesn’t have the right signature, so Score didn’t take it.',
  other: 'The newest app on GitHub isn’t the one its name says, so Score didn’t take it.',
  large: 'The newest app on GitHub is too large, so Score didn’t take it.',
  unkept: 'Couldn’t store the new app. Check the free space on this computer.',
} as const
/** Said after the first two, and only while it is true. */
export const AGAIN = ' Score tries again by itself.'
type Problem = keyof typeof SAID
type Looked = { ok: true } | { ok: false; why: Problem }

export interface AppUpdates {
  status(): Promise<Status>
  setOn(on: boolean): void
  /** False: there is nobody to ask, in fake mode or without a key. */
  readonly asks: boolean
  checkNow(): Promise<unknown>
  start(): void
  stop(): Promise<void>
  forPhones: FetchedApps
}

/**
 * New versions of the phone app, from the releases on GitHub (decision 282). Without a pinned key nothing of it runs: no request goes out and no
 * fetched file is offered. `network: false`: fake mode and made-up worlds, which ask nobody.
 */
export function createAppUpdates(options: {
  db: ScoreDb
  home: string
  repo: string
  network: boolean
  onError: (error: unknown) => void
  key?: string | null
  level?: number
  clock?: () => number
  random?: () => number
  fetch?: typeof fetch
}): AppUpdates {
  const { db, home, repo, network, onError, key = APP_KEY } = options
  const { clock = Date.now, random = Math.random } = options
  const store = metaOf(db)
  const kept = key === null ? null : keptApps(home, key, options.level)
  const releases = releasesOf(repo, options.fetch)
  /** The file of a release never changes, so one that was refused isn't fetched again and again. */
  let refused: { asset: number; why: Problem } | null = null

  async function fetchNew(app: ReleasedApp, to: NonNullable<typeof kept>, signal: AbortSignal) {
    const { build, version, asset, size } = app
    const { ready, held } = await to.look()
    if (build <= Math.max(ready?.facts.build ?? 0, held?.facts.build ?? 0)) return null
    if (refused?.asset === asset) return refused.why
    const refuse = (why: Problem) => (refused = { asset, why }).why
    if (size > APP_FILE_MAX) return refuse('large')
    // GitHub may say a smaller size than the file has.
    const bytes = await releases
      .download(app, signal)
      .catch((error: unknown) =>
        error instanceof GuardedFetchError && error.code === 'too_large' ? 'large' : 'unreached',
      )
    if (bytes === 'large') return refuse(bytes)
    if (bytes === 'unreached') return bytes
    const signed = signedApp(bytes, key!)
    if (!signed.ok) return refuse(signed.why)
    if (signed.facts.build !== build || signed.facts.version !== version) return refuse('other')
    try {
      await to.save(bytes, signed.facts)
    } catch (error) {
      onError(error)
      return 'unkept'
    }
    return null
  }
  async function look(signal: AbortSignal): Promise<Looked> {
    if (!kept) return { ok: true }
    const answer = await releases.newest(signal).catch(() => 'unreached' as const)
    const why =
      answer === 'unreached' || answer === null
        ? (answer ?? 'unreadable')
        : answer.app && (await fetchNew(answer.app, kept, signal))
    if (signal.aborted) return { ok: false, why: 'unreached' }
    await kept.tidy().catch(onError)
    if (why !== 'unreached') store.write('checkedAt', new Date(clock()).toISOString())
    store.write('problem', why)
    return why === null ? { ok: true } : { ok: false, why }
  }

  const daily = createDailyCheck<Looked>({
    ...{ clock, random, onError, check: look },
    isOn: () => store.read('on') !== 'false',
    // At each start, but not with all who start their computers at the same hour.
    firstMs: () => Math.round((1 + 9 * random()) * MINUTE),
    stopped: { ok: false, why: 'unreached' },
  })
  const asks = network && key !== null
  return {
    async status() {
      const found = await kept?.look()
      const name = (one: { facts: { version: string; build: number } } | null | undefined) =>
        one ? { version: one.facts.version, build: one.facts.build } : null
      const why = store.read('problem')
      const on = store.read('on') !== 'false'
      const again = on && (why === 'unreached' || why === 'unreadable') ? AGAIN : ''
      return {
        ...{ on, setUp: key !== null },
        checkedAt: store.read('checkedAt'),
        ...{ ready: name(found?.ready), held: name(found?.held) },
        lastProblem: why !== null && Object.hasOwn(SAID, why) ? SAID[why as Problem] + again : null,
      }
    },
    setOn: (on) => store.write('on', String(on)),
    asks,
    checkNow: async () => (asks ? daily.checkNow() : undefined),
    start: () => void (asks && daily.start()),
    stop: daily.stop,
    forPhones: kept?.forPhones ?? { look: async () => null, take: async () => null },
  }
}

function metaOf({ sqlite }: ScoreDb) {
  type Key = 'on' | 'checkedAt' | 'problem'
  return {
    read(key: Key): string | null {
      const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(`appUpdates.${key}`)
      return row === undefined ? null : z.object({ value: z.string() }).parse(row).value
    },
    write(key: Key, value: string | null): void {
      if (value === null)
        return void sqlite.prepare('DELETE FROM meta WHERE key = ?').run(`appUpdates.${key}`)
      sqlite
        .prepare(
          'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        )
        .run(`appUpdates.${key}`, value)
    },
  }
}
