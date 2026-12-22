import { CodingRuntimeSchema, type AgentDetail } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { engineOf, isCodingId, runtimeOfAgent } from '../../src/engines/engine-of.ts'
import '../db-helpers.ts'
import '../helpers/fast-check-seed.ts'
import {
  migrated,
  recordingCoding,
  recordingPort,
  registryOver,
  storeAgent,
  storeRun,
} from './engines-helpers.ts'

// RT.R1b: one stored row decides who runs an agent, one stored value decides who stops a run.

const RUNTIMES = CodingRuntimeSchema.options
const IDS = ['lead', 'builder', 'reviewer', 'designer', 'coder', 'helper'] as const
const row = fc.record({ runtime: fc.constantFrom(...RUNTIMES), removed: fc.boolean() })
/** For each id: a row in the coding agents' table, or none. */
const team = fc.tuple(...IDS.map(() => fc.option(row, { nil: undefined })))
type Team = readonly ({ runtime: string; removed: boolean } | undefined)[]

const detail = (id: string, runtime?: string) =>
  ({ id, name: id, model: null, ...(runtime ? { runtime } : {}) }) as unknown as AgentDetail

function world(rows: Team) {
  const db = migrated()
  db.sqlite.exec('DELETE FROM runs; DELETE FROM coding_agents;')
  rows.forEach((stored, at) => {
    if (stored) storeAgent(db, IDS[at]!, stored.runtime, stored.removed)
  })
  // Hermes has a profile for every id: the worst case.
  const everyone = IDS.map((id) => detail(id))
  const hermes = recordingPort({
    listAgents: everyone,
    listAgentDetails: everyone,
    deliverDecision: 'applied',
    answerQuestion: 'applied',
  })
  const coding = recordingCoding(
    rows.flatMap((stored, at) =>
      stored && !stored.removed ? [detail(IDS[at]!, stored.runtime)] : [],
    ),
  )
  return { db, hermes, coding, port: registryOver(db, hermes.port, coding.coding) }
}

test('engineOf says what the stored row says, removed or not; an id without a row is Hermes', () => {
  fc.assert(
    fc.property(team, (rows) => {
      const { db, port } = world(rows)
      rows.forEach((stored, at) => {
        const id = IDS[at]!
        const expected = !stored ? 'hermes' : stored.runtime === 'codex' ? 'codex' : null
        expect(engineOf(db.sqlite, id)).toBe(expected)
        expect(port.engines.engineOf(id)).toBe(expected)
        expect(runtimeOfAgent(db.sqlite, id)).toBe(stored?.runtime ?? 'hermes')
        expect(isCodingId(db.sqlite, id)).toBe(stored !== undefined)
      })
    }),
    { numRuns: 25 },
  )
})

test('no id is served by two engines: each is listed at most once, by the engine of its row', async () => {
  await fc.assert(
    fc.asyncProperty(team, async (rows) => {
      const { db, port, hermes, coding } = world(rows)
      for (const list of [await port.engines.listAgents(), await port.engines.listAgentDetails()]) {
        const ids = list.map((agent) => agent.id)
        expect(new Set(ids).size).toBe(ids.length)
        const shown = IDS.filter((_, at) => !rows[at]?.removed)
        expect([...ids].sort()).toEqual([...shown].sort())
        for (const agent of list) expect(agent.engine).toBe(engineOf(db.sqlite, agent.id))
      }
      hermes.calls.length = coding.calls.length = 0
      for (const [at, id] of IDS.entries()) {
        if (rows[at]?.removed) {
          // A removed agent takes no new work from anyone (RT.R1b review).
          expect(() => port.engines.engineFor(id)).toThrow('This agent was removed')
          expect([...hermes.calls, ...coding.calls]).toEqual([])
          continue
        }
        await port.engines.engineFor(id).startRun({ agentId: id, input: 'x', turnId: id })
        const [asked, other] = rows[at] ? [coding, hermes] : [hermes, coding]
        expect(asked.calls.splice(0).map((call) => call.method)).toEqual(['startRun'])
        expect(other.calls).toEqual([])
      }
    }),
    { numRuns: 25 },
  )
})

test('a run is stopped and answered by the engine stored on it, whatever its agent is now', async () => {
  const run = fc.record({
    agent: fc.integer({ min: 0, max: IDS.length - 1 }),
    runtime: fc.constantFrom('hermes', ...RUNTIMES),
  })
  await fc.assert(
    fc.asyncProperty(team, fc.array(run, { minLength: 1, maxLength: 6 }), async (rows, stored) => {
      const { db, port, hermes, coding } = world(rows)
      hermes.calls.length = coding.calls.length = 0
      for (const [at, { agent, runtime }] of stored.entries()) {
        const agentId = IDS[agent]!
        const runId = `run-${at}`
        storeRun(db, runId, agentId, runtime)
        const engine = port.engines.engineOfRun(runId, agentId)
        await engine.stopRun({ agentId, runId })
        const [asked, other] = runtime === 'hermes' ? [hermes, coding] : [coding, hermes]
        expect(asked.calls.splice(0)).toEqual([{ method: 'stopRun', args: [{ agentId, runId }] }])
        expect(other.calls).toEqual([])
        // A decision for a coding run never reaches the profile of the same name.
        const decision = {
          approvalId: 'a',
          origin: 'gateway',
          profile: agentId,
          runId,
          requestId: 'r',
          choice: 'once',
        } as unknown as Parameters<typeof engine.deliverDecision>[0]
        await engine.deliverDecision(decision)
        expect(hermes.calls.splice(0)).toHaveLength(runtime === 'hermes' ? 1 : 0)
      }
    }),
    { numRuns: 25 },
  )
})

test('a run stored for an engine this server doesn’t have is refused, and reaches neither of the others', async () => {
  const { db, port, hermes, coding } = world([])
  storeRun(db, 'later', 'lead', 'score')
  const engine = port.engines.engineOfRun('later', 'lead')
  await expect(engine.stopRun({ agentId: 'lead', runId: 'later' })).rejects.toMatchObject({
    status: 422,
    message: 'Score isn’t available in this version of Score.',
  })
  expect(await engine.deliverDecision({} as never)).toBe('failed')
  expect(hermes.calls).toEqual([])
  expect(coding.calls).toEqual([])
})
