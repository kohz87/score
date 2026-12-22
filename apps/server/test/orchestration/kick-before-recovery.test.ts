import { afterEach, expect, test, vi } from 'vitest'
import { Orchestrator } from '../../src/domain/orchestration/executor.ts'
import { attachFakeLead } from '../../src/hermes/fake/fake-lead.ts'

import { attemptOf, create, harness, type Harness } from './harness.ts'

// Review of RT.R2, finding 5: the server answers requests before the orchestrator has recovered. A run started then was
// sent at once, and recovery took its attempt for one of the last start.

let h: Harness
afterEach(async () => h.close())

test('a run started before recovery is over is sent after it, once, and recovery closes nothing of it', async () => {
  h = await harness()
  await h.orch.close()
  const send = vi.spyOn(h.port, 'startRun')
  const next = new Orchestrator({
    db: h.db,
    ingest: h.ingest,
    port: h.port,
    access: h.access,
    fence: h.fence,
    clock: () => h.scheduler.now(),
    retryMs: 1000,
  })
  attachFakeLead(h.port, next)
  try {
    const { orchestration } = await next.create(create())
    next.kick()
    await next.idle()
    expect(send).not.toHaveBeenCalled()
    await next.start()
    await next.idle()
    expect(send).toHaveBeenCalledTimes(1)
    expect(attemptOf(h, orchestration.id, 'lead')).toMatchObject([
      { state: 'running', unknownReason: null },
    ])
  } finally {
    await next.close()
  }
})
