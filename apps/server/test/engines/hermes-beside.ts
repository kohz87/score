import type { ScoreDb } from '../../src/db/index.ts'
import type { EnginePort, ScoreEngine } from '../../src/engines/registry.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import type { FakeScheduler } from '../helpers/fake-scheduler.ts'

/** A team in the test Hermes, for the tests of what Score does with agents of another engine beside it. */
export function hermesTeam({ db, scheduler }: { db: ScoreDb; scheduler?: FakeScheduler }): {
  port: EnginePort
  engine: ScoreEngine
} {
  const said = () => ({ text: 'The step is done.', tools: [] })
  const port = new FakePort(1, { db, ...(scheduler ? { scheduler } : {}) }, false, said)
  // It is made an engine port by whoever takes it, and has no engine of Score's.
  return { port: port as never, engine: undefined as never }
}
