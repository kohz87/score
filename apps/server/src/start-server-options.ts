import type { FastifyInstance, FastifyServerOptions } from 'fastify'
import type { UnitBackendDeps } from './runtimes/coding/unit-backend.ts'

export interface StartServerOptions {
  logger?: FastifyServerOptions['logger']
  listen?: (app: FastifyInstance) => Promise<unknown>
  listenBridge?: (app: FastifyInstance) => Promise<unknown>
  webDirectory?: string
  /** Fake mode only: a made-up service manager, so that a made-up coding agent can take job steps (e2e). */
  codingUnits?: Partial<UnitBackendDeps>
}

export const INSECURE_FLAG_REMOVED =
  'SCORE_REMOTE_INSECURE_HTTP was removed and is ignored: Score serves its app over HTTPS only (see /setup/https)'
