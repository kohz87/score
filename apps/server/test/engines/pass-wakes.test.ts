import { afterEach, beforeEach, expect, test } from 'vitest'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { enginePort } from '../../src/engines/registry.ts'
import type { HermesPort } from '../../src/hermes/index.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import { exchangeHarness, type Harness } from '../domain/exchange-harness.ts'

// NT-5c: nobody waits for a pass any more, so a turn queued in the moment a pass ends must start another one. Before, the
// pass counted as running a moment after it had looked for the last time, and the turn waited up to 10 s for the timer.

let h: Harness
beforeEach(() => {
  h = exchangeHarness()
})
afterEach(() => h.close())

test('NT-5c: a turn queued at any moment around the end of a pass is started without the timer', async () => {
  for (let moment = 0; moment < 160; moment++) {
    h.close()
    h = exchangeHarness()
    const ingest = createIngest(h.db)
    const port = enginePort({ port: {} as HermesPort, db: h.db })
    const engineFor = port.engines.engineFor
    const startRun = (req: { agentId: string; turnId: string }) =>
      Promise.resolve({ runId: h.start(req.agentId, req.turnId).runId })
    port.engines.engineFor = (id) => ({ ...engineFor(id), startRun }) as never
    const errors: unknown[] = []
    const dispatcher = new RoutingDispatcher(h.db, ingest, port, (error) => errors.push(error))
    try {
      h.ask('lead', 'First.')
      dispatcher.kick()
      for (let n = 0; n < moment; n++) await Promise.resolve()
      h.ask('builder', 'Second.')
      dispatcher.kick()
      await dispatcher.idle()
      expect([moment, errors, h.pending()]).toEqual([moment, [], []])
    } finally {
      await dispatcher.close()
      await ingest.close()
    }
  }
}, 60_000)
