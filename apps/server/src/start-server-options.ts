import type { FastifyInstance, FastifyServerOptions } from 'fastify'
import type { HermesSource } from './domain/hermes-copy/types.ts'
import type { NetworkDoorOptions } from './network-door/door.ts'
import type { ScorePartsDeps } from './start-server-score.ts'
import type { UnitBackendDeps } from './runtimes/coding/unit-backend.ts'

export interface StartServerOptions {
  logger?: FastifyServerOptions['logger']
  listen?: (app: FastifyInstance) => Promise<unknown>
  listenBridge?: (app: FastifyInstance) => Promise<unknown>
  webDirectory?: string
  /** Fake mode only: a made-up service manager, so that a made-up coding agent can take job steps (e2e). */
  codingUnits?: Partial<UnitBackendDeps>
  /** Fake mode only: another made-up Hermes to copy agents from, for a test that changes it as a person would, there. */
  hermesCopy?: HermesSource
  /** Tests only: made-up addresses for the network door, and its pace. */
  networkDoor?: Partial<Pick<NetworkDoorOptions, 'addressesOf' | 'everyMs' | 'now'>>
  /** Tests only: live mode with a made-up model, computer and time, so that nothing is started and nobody is asked. */
  madeUp?: Pick<ScorePartsDeps, 'providers' | 'programs' | 'clock'>
}

export const INSECURE_FLAG_REMOVED =
  'SCORE_REMOTE_INSECURE_HTTP was removed and is ignored: Score serves its app over HTTPS only (see /setup/https)'
