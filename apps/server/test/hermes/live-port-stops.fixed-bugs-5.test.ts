import { expect, test, vi } from 'vitest'
import { readRun } from '../../src/domain/engine/run-records.ts'
import { createLivePort, installLivePortHooks, type LivePortEnv } from './live-port-helpers.ts'

// Fixed-bugs-5 (3.7.2 review, 564346c1): a stop request older than an hour is forgotten, so a much later Stop is a
// first ask again (it asks Hermes and does not end Score's record as "never ended").

let env: LivePortEnv
let port: ReturnType<typeof createLivePort> | undefined

installLivePortHooks(
  (state) => {
    env = state.env
    port = state.port
  },
  () => ({ env, port }),
)

test('a Stop asked more than an hour ago does not count toward the second-Stop grace', async () => {
  const live = (port = createLivePort(env))
  await live.start(env.ingest)
  const started = await live.startRun({
    agentId: 'builder',
    input: 'hello',
    turnId: 'old-stop-source',
    model: 'fixture-model',
  })
  await expect.poll(() => readRun(env.db.sqlite, started.runId).status).toBe('completed')
  env.db.sqlite
    .prepare("UPDATE runs SET status = 'running', ended_at = NULL WHERE id = ?")
    .run(started.runId)
  await live.stopRun({ agentId: 'builder', runId: started.runId })
  expect(readRun(env.db.sqlite, started.runId).status).toBe('running')
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000 + 60_000)
  try {
    await live.stopRun({ agentId: 'builder', runId: started.runId })
    // The earlier ask is forgotten: this Stop only asks Hermes again, it does not end the run in Score.
    expect(readRun(env.db.sqlite, started.runId).status).toBe('running')
    // ... and it is remembered now: the next Stop after the grace ends it.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000)
    await live.stopRun({ agentId: 'builder', runId: started.runId })
    await expect.poll(() => readRun(env.db.sqlite, started.runId).status).toBe('cancelled')
  } finally {
    vi.restoreAllMocks()
  }
})
