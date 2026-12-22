import { setTimeout as wait } from 'node:timers/promises'
import { providerKeys, type EnvironmentKeys, type ProviderKeys } from './auth/provider-keys.ts'
import { homeSealer } from './auth/sealing.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import { listProviderRows } from './domain/model-providers.ts'
import { providerRef } from './domain/model-provider-ref.ts'
import { createPriceCall } from './domain/prices/cost.ts'
import { createPriceJob, type PriceJob } from './domain/prices/job.ts'
import { createPriceStore } from './domain/prices/store.ts'
import { createProviderFor } from './domain/provider-factory.ts'
import { scoreAgentDetails } from './domain/score-agents/detail.ts'
import type { ScoreEngine } from './engines/registry.ts'
import type { Ingest } from './hub/ingest.ts'
import { createScoreEngine } from './runtimes/score/engine.ts'
import { fakeModeProviders } from './runtimes/score/fake-provider.ts'
import { runTurn } from './runtimes/score/loop.ts'
import { createProvider } from './runtimes/score/providers/create.ts'
import type { Clock, ProviderFor } from './runtimes/score/types.ts'

/** Score's own runtime as the server holds it: what starts and stops, and what its routes need. */
export interface ScoreParts {
  engine: ScoreEngine
  keys: ProviderKeys
  provider: ProviderFor
  /** Undefined in fake mode, which asks nobody for prices. */
  priceJob: PriceJob | undefined
}

const clock: Clock = {
  now: Date.now,
  sleep: (ms, signal) => wait(ms, undefined, { signal }),
}

/**
 * Joins the parts of Score's own runtime (RT.R2). It starts nothing: recovery, the price job and every turn come later.
 * Fake mode never gets `createProvider`, so no request of it can leave this machine (RT-runtime.md 13 #23).
 */
export function buildScoreParts(deps: {
  config: Config
  db: ScoreDb
  ingest: Ingest
  environment: EnvironmentKeys
  /** Why Score holds all agent work, or null. */
  frozen(this: void): string | null
  onError(this: void, error: unknown): void
}): ScoreParts {
  const { config, db, ingest, environment, frozen, onError } = deps
  const fake = config.mode === 'fake'
  const sealer = homeSealer(config.home)
  const keys = providerKeys({ sealer: () => sealer, environment })
  // The redactor learns every stored key here, before the first request, event or log line of an agent (5.1); those of the
  // environment it knows already. A key that doesn't open stops nothing: its provider says so (`keyProblem`).
  for (const row of listProviderRows(db.sqlite)) keys.describe(row)

  const provider = createProviderFor({
    db,
    keys,
    create: fake ? fakeModeProviders() : createProvider,
  })
  const prices = createPriceStore(db)
  const labelOf = (id: string) => providerRef(db.sqlite, id)?.label ?? null
  const engine = createScoreEngine({
    db,
    ingest,
    clock,
    runTurn,
    provider,
    priceCall: createPriceCall(db),
    windowOf: ({ providerId, model }) => prices.windowOf(providerId, model),
    agents: async () => db.read((sqlite) => scoreAgentDetails(sqlite, labelOf)),
    frozen,
    onError,
  })
  return { engine, keys, provider, priceJob: fake ? undefined : createPriceJob({ db, onError }) }
}
