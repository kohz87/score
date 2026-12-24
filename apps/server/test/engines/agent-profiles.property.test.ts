import {
  CodingRuntimeSchema,
  ENGINE_CAPABILITIES,
  ChangeableEngineSchema,
  type AgentDetail,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import {
  capabilitiesOf,
  engineOf,
  engineOfRuntime,
  isIdTaken,
  isRemovedAgent,
  isRemovedProfile,
  runtimeOfAgent,
} from '../../src/engines/engine-of.ts'
import '../db-helpers.ts'
import '../helpers/fast-check-seed.ts'
import {
  migrated,
  recordingCoding,
  recordingPort,
  recordingScore,
  registryOver,
  storeAgent,
  storeProfile,
} from './engines-helpers.ts'

/** What the CHECK allows since RT.R7: `hermes` is an agent that went back there. A switched program has no profiles. */
const PROFILE_ENGINES = ChangeableEngineSchema.options
// RT.R2-1: `agent_profiles` in front of `coding_agents`. Any mix of rows the database takes, also ones Score never writes: one engine
// an agent.

const IDS = ['lead', 'builder', 'reviewer'] as const
const none = <T>(value: fc.Arbitrary<T>) => fc.option(value, { nil: undefined })
const agent = fc.record({
  profile: none(fc.record({ engine: fc.constantFrom(...PROFILE_ENGINES), removed: fc.boolean() })),
  coding: none(
    fc.record({ runtime: fc.constantFrom(...CodingRuntimeSchema.options), removed: fc.boolean() }),
  ),
  /** `renamed`: a row without an operation, which a rename of any agent writes. */
  lifecycle: none(fc.constantFrom('made', 'removed', 'renamed')),
  projection: none(fc.constantFrom('hermes', 'codex', 'score')),
})
type Agent = typeof agent extends fc.Arbitrary<infer T> ? T : never
const team = fc.tuple(agent, agent, agent)

const detail = (id: string, runtime?: string) =>
  ({ id, name: id, model: null, ...(runtime ? { runtime } : {}) }) as unknown as AgentDetail

let db: ScoreDb
beforeEach(() => {
  db = migrated()
})
/** A Codex profile's details are in `coding_agents`, so that row says Codex too (0116). */
const agrees = ({ profile, coding }: Agent) =>
  profile?.engine !== 'codex' || profile.removed || !coding || coding.runtime === 'codex'
function store(agents: readonly Agent[]) {
  db.sqlite.exec(
    'DELETE FROM agent_profiles; DELETE FROM coding_agents; DELETE FROM agent_lifecycle; DELETE FROM agents_proj;',
  )
  agents.forEach(({ profile, coding, lifecycle, projection }, at) => {
    const id = IDS[at]!
    if (profile) storeProfile(db, id, profile.engine, profile.removed)
    if (coding) storeAgent(db, id, coding.runtime, coding.removed)
    if (lifecycle)
      db.sqlite
        .prepare(
          'INSERT INTO agent_lifecycle (agent_id, incarnation_id, state, operation_id) VALUES (?, ?, ?, ?)',
        )
        .run(
          id,
          randomUUID(),
          lifecycle === 'removed' ? 'removed' : 'ready',
          lifecycle === 'renamed' ? null : randomUUID(),
        )
    if (projection)
      db.sqlite
        .prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
        .run(id, JSON.stringify(projection === 'hermes' ? {} : { runtime: projection }))
  })
}
function expectedRuntime({ profile, coding, lifecycle, projection }: Agent): string {
  if (profile && !profile.removed) return profile.engine
  if (coding && !coding.removed) return coding.runtime
  // Whatever was removed keeps its engine, so nothing of it reaches a Hermes profile of the same name, unless a Hermes
  // agent holds the id since.
  if (lifecycle === 'made' || projection === 'hermes') return 'hermes'
  return coding?.runtime ?? profile?.engine ?? 'hermes'
}
/** It was removed, no live row has the id, and no Hermes agent holds it since. A removed row of Hermes's says nothing. */
const isRemoved = ({ profile, coding, lifecycle, projection }: Agent) =>
  (coding ?? (profile?.engine === 'hermes' ? undefined : profile)) !== undefined &&
  (profile?.removed ?? true) &&
  (coding?.removed ?? true) &&
  lifecycle !== 'made' &&
  projection !== 'hermes'
/** Removed, or a Codex profile without the live `coding_agents` row that holds its details. */
const takesNoWork = (stored: Agent) =>
  isRemoved(stored) ||
  (stored.profile?.engine === 'codex' &&
    !stored.profile.removed &&
    (stored.coding?.removed ?? true))

test('one engine an agent: a live profile, else a live coding row, else who holds the id since, else what was removed', () => {
  fc.assert(
    fc.property(team, (agents) => {
      store(agents)
      agents.forEach((stored, at) => {
        const id = IDS[at]!
        const runtime = expectedRuntime(stored)
        const engine = engineOfRuntime(runtime, db.sqlite)
        expect(runtimeOfAgent(db.sqlite, id)).toBe(runtime)
        expect(engineOf(db.sqlite, id)).toBe(engine)
        expect(capabilitiesOf(db.sqlite, id)).toBe(engine && ENGINE_CAPABILITIES[engine])
        expect(isIdTaken(db.sqlite, id)).toBe(Boolean(stored.profile ?? stored.coding))
        expect(isRemovedAgent(db.sqlite, id)).toBe(isRemoved(stored))
      })
    }),
    { numRuns: 300 },
  )
})

test('an id is in at most one list, and new work goes to that engine or to nobody', async () => {
  await fc.assert(
    fc.asyncProperty(
      team.filter((agents) => agents.every(agrees)),
      async (agents) => {
        store(agents)
        // Hermes has a profile for every id: the worst case.
        const everyone = IDS.map((id) => detail(id))
        const hermes = recordingPort({ listAgents: everyone, listAgentDetails: everyone })
        const coding = recordingCoding(
          agents.flatMap((stored, at) =>
            stored.coding && !stored.coding.removed
              ? [detail(IDS[at]!, stored.coding.runtime)]
              : [],
          ),
        )
        const score = recordingScore(
          agents.flatMap((stored, at) =>
            stored.profile?.engine === 'score' && !stored.profile.removed
              ? [detail(IDS[at]!, 'score')]
              : [],
          ),
        )
        const { engines } = registryOver(db, hermes.port, coding.coding, score.score)
        const parts = [hermes, coding, score]
        const lists = [await engines.listAgents(), await engines.listAgentDetails()]
        for (const list of lists) {
          const ids = list.map(({ id }) => id)
          expect(new Set(ids).size).toBe(ids.length)
          for (const { id, engine } of list) expect(engine).toBe(engineOf(db.sqlite, id))
        }
        for (const [at, id] of IDS.entries()) {
          for (const { calls } of parts) calls.length = 0
          const refused = takesNoWork(agents[at]!)
          const listed = lists[0]!.some((shown) => shown.id === id)
          let engine
          try {
            engine = engines.engineFor(id)
          } catch (error) {
            expect(error).toMatchObject({ status: 422, code: 'agent_removed' })
            expect(listed, id).toBe(false)
            expect(refused, id).toBe(true)
            continue
          }
          // Whoever takes work is in the list. A removed agent takes none, unless its id is held again since.
          expect(refused, id).toBe(false)
          expect(listed, id).toBe(true)
          expect(isRemovedProfile(db.sqlite, id)).toBe(false)
          await engine.startRun({ agentId: id, input: 'x', turnId: id })
          const runtime = runtimeOfAgent(db.sqlite, id)
          const asked = runtime === 'hermes' ? hermes : runtime === 'score' ? score : coding
          for (const part of parts)
            expect(part.calls.map(({ method }) => method)).toEqual(
              part === asked ? ['startRun'] : [],
            )
        }
      },
    ),
    { numRuns: 100 },
  )
})

test('who holds the id since is looked up for a removed profile only: a live one never reads the stored agent', () => {
  // Not JSON, so reading it throws.
  const damaged = db.sqlite.prepare(
    "INSERT OR REPLACE INTO agents_proj (id, detail) VALUES (?, '{')",
  )
  for (const id of IDS) damaged.run(id)
  storeProfile(db, 'lead', 'score')
  storeProfile(db, 'builder', 'codex')
  storeProfile(db, 'reviewer', 'score', true)
  expect(runtimeOfAgent(db.sqlite, 'lead')).toBe('score')
  expect(runtimeOfAgent(db.sqlite, 'builder')).toBe('codex')
  expect(() => runtimeOfAgent(db.sqlite, 'reviewer')).toThrow(/JSON/)
})
