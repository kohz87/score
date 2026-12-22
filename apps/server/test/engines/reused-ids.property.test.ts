import { OfferedCodingRuntimeSchema, type AgentDetail } from '@score/contract'
import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { beforeEach, expect, test, vi } from 'vitest'
import { readAgent, storeAgent as project } from '../../src/domain/agents.ts'
import {
  createRepeating,
  jobsOf,
  removeRepeating,
  turnOffJobsOf,
} from '../../src/domain/repeating/store.ts'
import { removeProfile } from '../../src/domain/engine-change/profile-rows.ts'
import {
  addNote,
  memorySection,
  notesOf,
  removeAllNotes,
} from '../../src/domain/score-agents/memory.ts'
import { removeScoreAgent } from '../../src/domain/score-agents/store.ts'
import {
  putSkill,
  removeAllTicks,
  setSkillFor,
  skillNamesOf,
} from '../../src/domain/skills/store.ts'
import { engineOf, isIdTaken } from '../../src/engines/engine-of.ts'
import { getCodingAgent, removeCodingAgent } from '../../src/runtimes/coding/store.ts'
import '../helpers/fast-check-seed.ts'
import {
  db,
  makeRoom,
  request,
  say,
  setupCodingRuntime,
  style,
  workspace,
} from '../runtimes/coding-runtime-helpers.ts'
import { openReplies } from '../runtimes/engines-off-helpers.ts'
import { changeNow } from './engine-change-helpers.ts'
import {
  migrated,
  NOW,
  recordingCoding,
  recordingPort,
  recordingScore,
  registryOver,
  storeAgent,
  storeProfile,
} from './engines-helpers.ts'

// RT.R1b review, P1: before R1b a Hermes agent could take the id of a removed coding agent. Its row must not hide it.

const detail = (id: string, runtime?: string): AgentDetail => ({
  id,
  name: id,
  role: '',
  style: { color: '#19C39A', shape: 'hexagon' },
  status: 'idle',
  activity: null,
  model: null,
  served: true,
  tagline: '',
  personality: { excerpt: '', source: 'SOUL.md' },
  reportsTo: null,
  worksIn: null,
  rulesFile: null,
  skills: [],
  memory: [],
  tools: [],
  helpersMax: null,
  routines: [],
  channels: [],
  permissions: [],
  ...(runtime ? { runtime: runtime as 'codex' } : {}),
})

const ID = 'builder'
const SKILL = {
  ...{ name: 'notes', description: 'Notes', digest: 'a'.repeat(64) },
  files: [{ path: 'SKILL.md', text: 'x' }],
}
const lifecycle = (sqlite: typeof db.sqlite, state: string, operation: string | null) =>
  sqlite
    .prepare(
      `INSERT INTO agent_lifecycle (agent_id, incarnation_id, state, operation_id) VALUES (?, ?, ?, ?)
       ON CONFLICT (agent_id) DO UPDATE SET state = excluded.state,
         operation_id = COALESCE(excluded.operation_id, operation_id)`,
    )
    .run(ID, randomUUID(), state, operation)

/** What 3.x let happen to one id, written as 3.x wrote it. */
const OPS = [
  'add codex',
  'add claude-code',
  'rename',
  'remove',
  'make hermes profile', // through Score: a lifecycle row from the operation
  'hermes setup stopped', // the same, and it needs attention
  'outside hermes profile', // made in Hermes: only its projection
  'change engine', // RT.R3-13: between Codex and Score, back and forth
] as const

test('any order of create, remove and create again: one engine serves the id, the last one that took it', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.constantFrom(...OPS), { maxLength: 9 }), async (ops) => {
      const world = migrated()
      const { sqlite } = world
      sqlite.exec(
        `DELETE FROM coding_agents; DELETE FROM agents_proj; DELETE FROM agent_lifecycle;
         DELETE FROM agent_profile_texts; DELETE FROM agent_profiles; DELETE FROM agent_styles;
         DELETE FROM score_memory; DELETE FROM score_skills; DELETE FROM score_repeating;`,
      )
      // Brings the provider of a changed agent.
      storeProfile(world, 'provider-only', 'score', true)
      putSkill(sqlite, SKILL, undefined, NOW)
      let codingRow = false
      let live: string | null = null
      let owner = 'hermes'
      /** How many agents had the id before this one. */
      let agents = 0
      /** The last of them that was given a skill. */
      let ticked = -1
      for (const op of ops) {
        if (op === 'rename') {
          // PATCH /api/agents/:id writes a ready row for a coding agent too: that is no sign of Hermes.
          if (live !== null) lifecycle(sqlite, 'ready', null)
        } else if (op === 'change engine') {
          if (live !== 'codex' && live !== 'score') continue
          // The change asks the person to end these first.
          for (const job of jobsOf(sqlite, ID)) removeRepeating(sqlite, job.id, NOW)
          const next: 'codex' | 'score' = live === 'codex' ? 'score' : 'codex'
          changeNow(world, ID, next)
          live = owner = next
          // RT.R4-5: a Score agent keeps notes, also while Codex runs it for a time.
          if (live === 'score') {
            addNote(
              sqlite,
              { agentId: ID, about: 'work', text: `Of agent ${agents}`, by: { kind: 'person' } },
              NOW,
            )
            setSkillFor(sqlite, ID, SKILL.name, true, NOW)
            ticked = agents
            const job = { title: `Of agent ${agents}`, prompt: 'x', schedule: 'every 1h' }
            createRepeating(sqlite, ID, { ...job, timezone: 'UTC' }, NOW)
          }
        } else if (op === 'remove') {
          if (live === null) continue
          if (live === 'score') {
            removeScoreAgent(sqlite, ID, NOW)
            turnOffJobsOf(sqlite, ID, 'This agent was removed.', NOW)
            removeCodingAgent(sqlite, ID, NOW)
            sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(ID)
            // Its first row was Codex': nobody runs a removed agent, so only the name of the engine differs.
            owner = 'codex'
          } else if (live === 'hermes') {
            lifecycle(sqlite, 'removed', randomUUID())
            if (readAgent(sqlite, ID)) project(sqlite, detail(ID))
          } else {
            removeCodingAgent(sqlite, ID, NOW)
            removeProfile(sqlite, ID, NOW)
            sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(ID)
          }
          removeAllNotes(sqlite, ID)
          removeAllTicks(sqlite, ID)
          live = null
          agents += 1
        } else if (live !== null) continue
        else if (op.startsWith('add ')) {
          // A coding row keeps its id for good; 3.x already refused a second one.
          if (codingRow) continue
          codingRow = true
          live = owner = op.slice(4)
          storeAgent(world, ID, live)
          project(sqlite, detail(ID, live))
        } else {
          live = owner = 'hermes'
          if (op !== 'outside hermes profile')
            lifecycle(
              sqlite,
              op === 'hermes setup stopped' ? 'needs_attention' : 'ready',
              randomUUID(),
            )
          // Score's own setup writes the projection with the lifecycle row, in one transaction.
          project(sqlite, detail(ID))
        }
      }
      // No note of an earlier agent is left for this one.
      expect(notesOf(sqlite, ID).every(({ text }) => text === `Of agent ${agents}`)).toBe(true)
      if (live === null) expect(memorySection(sqlite, ID)).toBe('')
      // Nor a repeating job that would run: those of an earlier one are off and say why.
      for (const job of jobsOf(sqlite, ID))
        expect(job).toMatchObject(
          live === 'score' && job.title === `Of agent ${agents}`
            ? { enabled: true }
            : { enabled: false, pausedReason: 'This agent was removed.' },
        )
      // Nor a skill; one that was given stays while another engine runs the agent.
      expect(skillNamesOf(sqlite, ID)).toEqual(ticked === agents ? [SKILL.name] : [])
      // The update. Hermes has a profile of that name whatever happened: the worst case.
      const hermes = recordingPort({ listAgents: [detail(ID)], listAgentDetails: [detail(ID)] })
      const coding = recordingCoding(
        live !== null && live !== 'hermes' && live !== 'score' ? [detail(ID, live)] : [],
      )
      const score = recordingScore(live === 'score' ? [detail(ID, live)] : [])
      const port = registryOver(world, hermes.port, coding.coding, score.score)
      const engine = ['hermes', 'codex', 'score'].includes(owner) ? owner : null
      expect(engineOf(sqlite, ID)).toBe(engine)
      expect(isIdTaken(sqlite, ID)).toBe(codingRow)
      const shown = (await port.engines.listAgentDetails()).filter((agent) => agent.id === ID)
      expect(shown).toHaveLength(live !== null || owner === 'hermes' ? 1 : 0)
      hermes.calls.length = coding.calls.length = score.calls.length = 0
      const start = async () =>
        port.engines.engineFor(ID).startRun({ agentId: ID, input: 'x', turnId: 't' })
      if (owner !== 'hermes' && live === null) {
        await expect(start()).rejects.toMatchObject({ status: 422, code: 'agent_removed' })
        expect([...hermes.calls, ...coding.calls, ...score.calls]).toEqual([])
      } else {
        await start()
        const asked = owner === 'hermes' ? hermes : owner === 'score' ? score : coding
        expect(asked.calls.map((call) => call.method)).toEqual(['startRun'])
        for (const other of [hermes, coding, score])
          if (other !== asked) expect(other.calls).toEqual([])
      }
    }),
    {
      numRuns: 200,
      examples: [
        [['add codex', 'remove', 'make hermes profile']],
        [['add codex', 'remove', 'hermes setup stopped', 'remove']],
        [['add codex', 'rename', 'remove']],
        [['add codex', 'change engine', 'remove']],
        [['add codex', 'change engine', 'change engine', 'remove', 'make hermes profile']],
      ],
    },
  )
})

setupCodingRuntime()
beforeEach(async () => {
  // The roster of the fake Hermes is projected.
  expect((await request('GET', '/api/agents')).statusCode).toBe(200)
})

const createCoding = (id: string) =>
  request('POST', '/api/coding-agents', {
    id,
    name: 'Again',
    runtime: OfferedCodingRuntimeSchema.options[0],
    workspace,
    style,
    permission: 'read-only',
    acknowledgeReads: true,
  })

test('a Hermes agent made on the id of a removed coding agent before the update still works', async () => {
  storeAgent(db, 'builder', 'codex', true)
  const listed = (await request('GET', '/api/agents')).json().items as { id: string }[]
  expect(listed.filter((agent) => agent.id === 'builder')).toMatchObject([{ engine: 'hermes' }])
  expect((await request('GET', '/api/agents/builder/model-settings')).statusCode).toBe(200)
  await makeRoom()
  await say('@builder please do it')
  await vi.waitFor(() =>
    expect(
      db.sqlite.prepare("SELECT runtime FROM runs WHERE profile = 'builder'").all(),
    ).toMatchObject([{ runtime: 'hermes' }]),
  )
  // Nobody else can take the id meanwhile.
  expect((await createCoding('builder')).statusCode).toBe(409)
  const create = { id: 'builder', name: 'Again', role: 'Builds', model: 'm', style }
  expect(
    (await request('POST', '/api/agents/preview', { kind: 'create', ...create })).statusCode,
  ).toBe(409)
})

test('a coding agent can’t be made on the id of a removed Hermes agent: it would never run', async () => {
  for (const state of ['removed', 'ready', 'deleting']) {
    db.sqlite
      .prepare(
        `INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES ('old', ?, ?)
         ON CONFLICT (agent_id) DO UPDATE SET state = excluded.state`,
      )
      .run(randomUUID(), state)
    const response = await createCoding('old')
    expect(response.statusCode, response.body).toBe(409)
    expect(response.json().error.message).toBe('An agent with this ID already exists.')
    expect(getCodingAgent(db.sqlite, 'old', true)).toBeNull()
  }
})

test.each(['codex', 'claude-code', 'opencode'])(
  'a turn waiting for a removed %s agent fails once and says the agent was removed',
  async (runtime) => {
    storeAgent(db, 'coder', runtime)
    await request('GET', '/api/agents')
    await makeRoom()
    // The agent goes between the message and its turn.
    db.sqlite.exec(
      `CREATE TRIGGER gone AFTER INSERT ON message_runs WHEN NEW.agent_id = 'coder'
       BEGIN UPDATE coding_agents SET removed_at = '${NOW}' WHERE id = 'coder'; END`,
    )
    await say('@coder please do it')
    await vi.waitFor(() => expect(openReplies()).toEqual([]))
    const rows = db.sqlite
      .prepare(
        `SELECT q.state, m.parts FROM message_runs q JOIN messages m ON m.id = q.message_id
         WHERE q.agent_id = 'coder'`,
      )
      .all() as { state: string; parts: string }[]
    expect(rows).toHaveLength(1)
    expect(rows[0]!.state).toBe('failed')
    expect(rows[0]!.parts).toContain('This agent was removed')
  },
)
