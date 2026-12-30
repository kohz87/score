import { APP_GUIDE } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { createApps, type Apps } from './apps/apps.ts'
import { createAsker, type Asker } from './apps/ask.ts'
import { createRenewal } from './apps/refresh.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import type { EnginePort } from './engines/registry.ts'
import type { Ingest } from './hub/ingest.ts'
import type { HandlerDeps } from './mcp/handlers/types.ts'
import type { MediaStore } from './media/store.ts'
import type { ScoreParts } from './start-server-score.ts'
import { foldersIn } from './domain/run-place.ts'
import { createAgentWorkspaces } from './workspace/agent-workspace.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

// Apps in the running server (RT.U3-8): the one store and the one asker, and who tells the open pages how a refresh went.

export interface ServerApps {
  store: Apps
  asker: Asker
  /** For the tools of agents, over MCP and inside Score. */
  tools: NonNullable<HandlerDeps['apps']>
  /** Once the agents are there: from now on the open pages hear how a refresh went. */
  start(): void
  /** Before the database closes: ends what an app asks, and stores what it used. */
  close(): Promise<void>
}

export interface ServerAppsDeps {
  config: Config
  db: ScoreDb
  ingest: Ingest
  media: MediaStore
  port: EnginePort
  asks: ScoreParts['asks']
  /** Why Score holds all agent work, or null. */
  frozen(this: void): string | null
  /** The app is made after its apps are. */
  app(this: void): Pick<FastifyInstance, 'dispatchTurns'> | undefined
  onError(this: void, error: unknown): void
  /** Tests look themselves, with null. */
  every?: number | null
}

/** One look for a burst of events. */
const SOON_MS = 200
/** What sends no event, as the schedule of a workflow, is found by then. */
const EVERY_MS = 30_000
/** These come by the hundred and change no refresh, or are the look's own. */
const NO_NEWS: ReadonlySet<string> = new Set(['message.delta', 'watch.frame', 'app.upserted'])

export function buildServerApps(deps: ServerAppsDeps): ServerApps {
  const { config, db, ingest, media, port, frozen, onError, every = EVERY_MS } = deps
  // Making it ends the questions that an earlier process left open.
  const asker = createAsker({ db, ...deps.asks, frozen, onError })
  const store = createApps({
    ...{ db, ingest, media },
    workspaces: createAgentWorkspaces(port, config, rootPolicyFor(config, db), foldersIn(db)),
    renewal: createRenewal({ frozen, dispatch: () => deps.app()?.dispatchTurns?.() }),
  })

  let closed = false
  let soon: NodeJS.Timeout | undefined
  let timer: NodeJS.Timeout | undefined
  let looking: Promise<void> | undefined
  const look = () => {
    soon = undefined
    if (closed) return
    // Whoever comes meanwhile gets a look of their own afterwards.
    if (looking) return wake()
    looking = store
      .tellRefreshes()
      .catch(onError)
      .finally(() => (looking = undefined))
  }
  function wake() {
    if (closed || soon) return
    soon = setTimeout(look, SOON_MS)
    soon.unref()
  }
  let stopListening = () => {}

  return {
    store,
    asker,
    tools: { store, guide: APP_GUIDE },
    start() {
      if (closed || every === null) return
      stopListening = ingest.onCommitted((events) => {
        if (events.some(({ type }) => !NO_NEWS.has(type))) wake()
      })
      timer = setInterval(wake, every)
      timer.unref()
      wake()
    },
    async close() {
      closed = true
      stopListening()
      clearTimeout(soon)
      clearInterval(timer)
      await Promise.all([asker.close(), looking])
    },
  }
}
