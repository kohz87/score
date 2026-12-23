import type { StreamEvent } from '@score/contract'
import { expect, test } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createHermesPort } from '../../src/hermes/index.ts'
import { scenarioDuration } from '../../src/hermes/fake/scenario.ts'
import { eventsFor, installFakeHooks, type FakeState } from './fake-helpers.ts'

// RT.U1-30: the sample story starts again every three minutes with new ids. It used to leave its "T-102 Publish the
// pagination notes" and its "May I push the pagination branch?" behind each time, so a test copy that ran for some hours
// asked for the same thing dozens of times.
let state: FakeState
installFakeHooks(
  (next) => (state = next),
  () => state,
)

/** What still waits for a person, by title, as the event log leaves it. */
function waiting(events: StreamEvent[]): string[] {
  const titles = new Map<string, string>()
  for (const event of events) {
    if (event.type === 'task.upserted')
      if (event.data.column === 'needs_you') titles.set(event.data.id, event.data.title)
      else titles.delete(event.data.id)
    if (event.type === 'approval.requested' || event.type === 'approval.updated')
      if (event.data.status === 'pending') titles.set(event.data.id, event.data.title)
      else titles.delete(event.data.id)
  }
  return [...titles.values()].sort()
}

test('the sample story never asks for the same thing twice, however often it repeats or restarts', async () => {
  const { db, ingest, scheduler, sink, onError } = state
  const looping = () => createHermesPort(loadConfig({}), { scheduler, onError })
  const round = scenarioDuration + 10_000
  let most = 0
  let port = looping()
  // Stopped at any point of a later round, whatever it asked for is still open when the story begins again.
  for (const rounds of [2.1, 2.3, 1.4, 1.6, 1.9, 3.2]) {
    await port.start(sink)
    for (let step = 0; step < rounds * 10; step++) {
      await scheduler.advance(round / 10)
      await ingest.drain()
      const titles = waiting(eventsFor(db))
      expect(titles).toEqual([...new Set(titles)])
      most = Math.max(most, titles.length)
    }
    await port.stop()
    port = looping()
  }
  // The sample still has something to answer.
  expect(most).toBeGreaterThanOrEqual(3)
  expect(onError).not.toHaveBeenCalled()
})
