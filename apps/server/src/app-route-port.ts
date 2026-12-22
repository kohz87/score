import type { ScoreDb } from './db/index.ts'
import { enginePort, type EnginePort } from './engines/registry.ts'
import type { HermesPort } from './hermes/index.ts'
import { createAgentDirectory, withAgentDirectory } from './http/agent-directory.ts'
import type { Ingest } from './hub/ingest.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'

/**
 * The port the routes see. Live Hermes reads cost seconds per profile, so pages read Hermes agents from Score's
 * projection (5.23); that directory only knows Hermes profiles, so it sits between the guard and the registry, which adds the
 * other engines' agents (otherwise its list hid the coding agents from every live route).
 */
export function routePort(options: {
  live: boolean
  port: HermesPort
  coding?: CodingRuntime | undefined
  db?: ScoreDb | undefined
  ingest?: Ingest | undefined
  warn?: (error: unknown) => void
}): EnginePort {
  const { port, coding, db, ingest } = options
  return enginePort({
    port,
    db,
    // Without a database and its event stream there is no team to add coding agents to.
    ...(db && ingest ? { coding } : {}),
    ...(options.live && db && ingest
      ? {
          layer: (guarded: HermesPort) =>
            withAgentDirectory(guarded, createAgentDirectory(guarded, db, ingest, options.warn)),
        }
      : {}),
  })
}
