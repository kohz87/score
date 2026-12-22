import type { FastifyInstance } from 'fastify'
import type { Ingest } from '../../src/hub/ingest.ts'

/**
 * A request no longer waits for the turns it queued to start, nor does the listener of committed events (invariant NT-5b).
 * A test that looks at those turns next does: with this, every request but a GET, and `flushListeners`, also wait for the
 * dispatcher's pass. `http/pass-not-awaited.test.ts` tests the app without it.
 */
export function awaitTurns<T extends FastifyInstance>(app: T, ingest?: Ingest): T {
  const idle = async () => app.turnsIdle?.()
  const inject = app.inject.bind(app) as (options: unknown) => Promise<unknown>
  app.inject = (async (options: string | { method?: string }) => {
    const response = await inject(options)
    if (typeof options !== 'string' && (options.method ?? 'GET').toUpperCase() !== 'GET')
      await idle()
    return response
  }) as unknown as T['inject']
  if (ingest) {
    const flush = ingest.flushListeners.bind(ingest)
    ingest.flushListeners = async () => {
      await flush()
      await idle()
      await flush()
    }
  }
  return app
}
