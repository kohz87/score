import { setTimeout as wait } from 'node:timers/promises'
import { providerKeys, type EnvironmentKeys, type ProviderKeys } from './auth/provider-keys.ts'
import { homeSealer } from './auth/sealing.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import { createAppUpdates, type AppUpdates } from './domain/app-updates/app-updates.ts'
import { connectorsChanged } from './domain/mcp-servers/changed.ts'
import { listProviderRows } from './domain/model-providers.ts'
import { providerRef } from './domain/model-provider-ref.ts'
import { createPriceCall } from './domain/prices/cost.ts'
import { createPriceJob, type PriceJob } from './domain/prices/job.ts'
import { mcpSecrets } from './domain/mcp-servers/store.ts'
import { createPriceStore } from './domain/prices/store.ts'
import { createProviderFor } from './domain/provider-factory.ts'
import { createSearchModels, type SearchModels } from './domain/web-search/models.ts'
import type { ProgramSearch } from './domain/web-search/program.ts'
import { serviceRow } from './domain/web-search/services.ts'
import { searchNow, type HasKey } from './domain/web-search/setting.ts'
import { scoreAgentDetails } from './domain/score-agents/detail.ts'
import type { ScoreEngine } from './engines/registry.ts'
import type { Ingest } from './hub/ingest.ts'
import type { MediaStore } from './media/store.ts'
import type { PinnedDeps } from './net/pinned-client.ts'
import { createScoreEngine } from './runtimes/score/engine.ts'
import { fakeModeProviders, type TeamReplies } from './runtimes/score/fake-provider.ts'
import { createProvider } from './runtimes/score/providers/create.ts'
import { createSearchService } from './runtimes/score/search-services/create.ts'
import { madeUpSearchService } from './runtimes/score/search-services/made-up.ts'
import type { SearchServiceFor } from './runtimes/score/search-services/types.ts'
import { createHelpers } from './runtimes/score/sub-agents/helpers.ts'
import type { AskerDeps } from './apps/ask.ts'
import type { Clock, ProviderFor } from './runtimes/score/types.ts'
import { buildConnectorPrograms } from './start-server-connector-programs.ts'
import type { SandboxPrograms } from './start-server-score-sandboxes.ts'
import { buildScoreTools, type MakeDeskPart, type ScoreTools } from './start-server-score-tools.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

/** Score's own runtime as the server holds it: what starts and stops, and what its routes need. */
export interface ScoreParts {
  engine: ScoreEngine
  keys: ProviderKeys
  provider: ProviderFor
  tools: Omit<ScoreTools, 'engineTools'>
  /** For the questions of apps (RT.U3-6). */
  asks: Pick<AskerDeps, 'clock' | 'provider' | 'priceCall' | 'windowOf'>
  /** For its setting (RT.R3-13). */
  webSearch: {
    hasKey: HasKey
    models: SearchModels
    serviceFor: SearchServiceFor
    program: ProgramSearch
  }
  /** Undefined in fake mode, which asks nobody for prices. */
  priceJob: PriceJob | undefined
  /** New versions of the phone app (decision 282). In fake mode it asks nobody. */
  appUpdates: AppUpdates
}

export const realClock: Clock = {
  now: Date.now,
  sleep: (ms, signal) => wait(ms, undefined, { signal }),
}

const NO_PROGRAM: ProgramSearch = {
  state: () => Promise.resolve('not_installed'),
  search: () => Promise.resolve({ problem: 'not_installed', tokens: null }),
}

export interface ScorePartsDeps {
  config: Config
  db: ScoreDb
  ingest: Ingest
  environment: EnvironmentKeys
  /** Codex, which can search the web on the person's plan (RT.R3-30). Left out: there is none. */
  coding?: { search: ProgramSearch } | undefined
  /** Why Score holds all agent work, or null. */
  frozen(this: void): string | null
  onError(this: void, error: unknown): void
  /** Whose sandboxes these are. Null, or left out: not known, so no command runs. */
  installationId?: string | null
  onNote?(this: void, text: string): void
  /** Tests only: a made-up model, Docker, computer and time. With a made-up model nobody is asked for prices either. */
  providers?: typeof createProvider
  programs?: SandboxPrograms
  clock?: Clock
  /** Fake mode only: what its example team says, and how fast. */
  madeUpReplies?: TeamReplies | undefined
  /** Where pictures of pages are kept, and read for a model that takes them. */
  media?: Pick<MediaStore, 'read' | 'store'>
  /** The agents' screens (RT.R6-8). Left out: no agent is offered a browser. */
  desks?: MakeDeskPart
  /** Tests only: a made-up network for the search services. */
  net?: PinnedDeps
}

/**
 * Joins the parts of Score's own runtime (RT.R2, RT.R3). It starts nothing: recovery, the price job and every turn come later.
 * Fake mode never gets `createProvider`, so no request of it can leave this machine (RT-runtime.md 13 #23).
 */
export function buildScoreParts(deps: ScorePartsDeps): ScoreParts {
  const { config, db, ingest, environment, frozen, onError, clock = realClock, media } = deps
  const fake = config.mode === 'fake'
  const sealer = homeSealer(config.home)
  const keys = providerKeys({ sealer: () => sealer, environment })
  // The redactor learns every stored key here, before the first request, event or log line of an agent (5.1); those of the
  // environment it knows already. A key that doesn't open stops nothing: its provider says so (`keyProblem`).
  for (const row of listProviderRows(db.sqlite)) keys.describe(row)
  const searchKey = serviceRow(db.sqlite, 'tavily')?.key
  if (searchKey) keys.describe(searchKey)

  const provider = createProviderFor({
    db,
    keys,
    readPicture: (id) => media?.read(id) ?? null,
    create: fake ? fakeModeProviders(deps.madeUpReplies) : (deps.providers ?? createProvider),
  })
  const priceCall = createPriceCall(db)
  const hasKey: HasKey = (row) => keys.describe(row).key !== null
  const searchModels = createSearchModels({ db, provider, clock })
  const serviceFor: SearchServiceFor = fake
    ? madeUpSearchService
    : (row) => createSearchService(row, { keys, net: deps.net })
  const program = deps.coding?.search ?? NO_PROGRAM
  const helpers = createHelpers({ db, ingest, clock, priceCall, onError })
  const { engineTools, ...tools } = buildScoreTools({
    helpers,
    ...{ fake, db, ingest, clock, onError, home: config.home, policy: rootPolicyFor(config, db) },
    ...{ secrets: mcpSecrets(() => sealer), sealer: () => sealer, programs: deps.programs },
    workspaceMaxGb: config.workspaceMaxGb,
    ...{ installationId: deps.installationId ?? null, media, desks: deps.desks },
    connectorPrograms: buildConnectorPrograms({
      onChange: (id) => connectorsChanged(ingest, onError)([id]),
      ...{ config, db, clock, onError, sealer: () => sealer },
      installationId: deps.installationId ?? null,
      madeUp: deps.programs !== undefined,
    }),
    onNote: deps.onNote ?? (() => undefined),
    search: {
      ...{ now: (sqlite) => searchNow(sqlite, hasKey), provider, models: searchModels, serviceFor },
      program,
    },
  })
  const prices = createPriceStore(db)
  const windowOf: AskerDeps['windowOf'] = ({ providerId, model }) =>
    prices.windowOf(providerId, model)
  const labelOf = (id: string) => providerRef(db.sqlite, id)?.label ?? null
  const engine = createScoreEngine({
    db,
    ingest,
    clock,
    runTurn: helpers.runTurn,
    provider,
    priceCall,
    windowOf,
    takesPictures: ({ providerId, model }) => prices.takesPictures(providerId, model),
    agents: async () => db.read((sqlite) => scoreAgentDetails(sqlite, labelOf)),
    frozen,
    tools: engineTools,
    memory: tools.memory,
    onError,
  })
  const network = !fake && !deps.providers
  const priceJob = network ? createPriceJob({ db, onError }) : undefined
  const { home, updateRepo: repo } = config
  const appUpdates = createAppUpdates({ db, home, repo, network, onError })
  const asks = { clock, provider, priceCall, windowOf }
  const webSearch = { hasKey, models: searchModels, serviceFor, program }
  return { engine, keys, provider, tools, asks, webSearch, priceJob, appUpdates }
}
