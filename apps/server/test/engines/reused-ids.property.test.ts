import { OfferedCodingRuntimeSchema, type AgentDetail } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeEach, expect, test, vi } from 'vitest'
import { readAgent, storeAgent as project } from '../../src/domain/agents.ts'
import { noteRemoved } from '../../src/domain/hermes-copy/leave.ts'
import {
  createRepeating,
  jobsOf,
  removeRepeating,
  turnOffJobsOf,
} from '../../src/domain/repeating/store.ts'
import { removedAgents } from '../../src/domain/shared-browser.ts'
import { removeProfile } from '../../src/domain/engine-change/profile-rows.ts'
import { addRow, deleteRowsOf, rowsOf } from '../../src/domain/score-agents/memory-rows.ts'
import { claimFolder, folderOfAgent, leaveFolder } from '../../src/knowledge/memory/places.ts'
import { removeScoreAgent } from '../../src/domain/score-agents/store.ts'
import {
  putSkill,
  removeAllTicks,
  setSkillFor,
  skillNamesOf,
} from '../../src/domain/skills/store.ts'
import { engineOf, isIdTaken } from '../../src/engines/engine-of.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import { getCodingAgent, removeCodingAgent } from '../../src/runtimes/coding/store.ts'
import '../helpers/fast-check-seed.ts'
import { movesOver } from '../hermes-copy/move-helpers.ts'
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
import { hermesTeam } from './hermes-beside.ts'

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
const root = realpathSync(mkdtempSync(join(tmpdir(), 'score-reused-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))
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
  'move or go back', // RT.R7-4: from Hermes to Score, and back from any other engine
] as const

test('any order of create, remove and create again: one engine serves the id, the last one that took it', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.constantFrom(...OPS), { maxLength: 9 }), async (ops) => {
      const world = migrated()
      const { sqlite } = world
      sqlite.exec(
        `DELETE FROM coding_agents; DELETE FROM agents_proj; DELETE FROM agent_lifecycle;
         DELETE FROM agent_profile_texts; DELETE FROM agent_profiles; DELETE FROM agent_styles;
         DELETE FROM score_memory; DELETE FROM memory_folders; DELETE FROM score_skills; DELETE FROM score_repeating;
         DELETE FROM hermes_copies; DELETE FROM hermes_left;`,
      )
      const moves = movesOver({ db: world, ingest: createIngest(world) }, root)
      // Brings the provider of a changed agent.
      storeProfile(world, 'provider-only', 'score', true)
      putSkill(sqlite, SKILL, undefined, NOW)
      /** The program of its coding row, which stays for good. */
      let codingRow: string | null = null
      /** That row is of an agent removed before this one. */
      let othersRow = false
      let live: string | null = null
      let owner = 'hermes'
      /** Its row still says that the Hermes agent before it was removed: the team doesn’t show it. */
      let hidden = false
      /** `was`: it went back. Either way its profile is Score's for good. */
      let moved: 'open' | 'was' | null = null
      /** How many agents had the id before this one. */
      let agents = 0
      /** The last of them that was given a skill. */
      let ticked = -1
      /** The last of them that had a screen: what its browser was signed in to lies in a folder of its id (R6-8). */
      let desk = -1
      /** Each folder of memory, and which of them it was given to. */
      const folders = new Map<string, number>()
      for (const op of ops) {
        if (op === 'rename') {
          // PATCH /api/agents/:id writes a ready row for a coding agent too: that is no sign of Hermes.
          if (live === null) continue
          lifecycle(sqlite, 'ready', null)
          hidden = false
        } else if (op === 'move or go back') {
          if (live === 'hermes' && hidden) {
            await expect(moves.move(ID)).rejects.toMatchObject({ status: 404 })
          } else if (live === 'hermes') {
            await moves.move(ID)
            live = owner = 'score'
            desk = agents
            moved = 'open'
          } else if (live !== null && moved === 'open') {
            moves.back(ID)
            live = owner = 'hermes'
            moved = 'was'
          }
        } else if (op === 'change engine') {
          if (live !== 'codex' && live !== 'score') continue
          // The change asks the person to end these first.
          for (const job of jobsOf(sqlite, ID)) removeRepeating(sqlite, job.id, NOW)
          const next: 'codex' | 'score' = live === 'codex' ? 'score' : 'codex'
          if (next === 'codex' && othersRow) {
            expect(() => changeNow(world, ID, next)).toThrow('belongs to an agent that was removed')
            continue
          }
          changeNow(world, ID, next)
          live = owner = next
          if (next === 'codex') codingRow = next
          // RT.R4-5: a Score agent keeps notes, also while Codex runs it for a time.
          if (live === 'score') {
            addRow(sqlite, { agentId: ID, about: 'work', text: `Of agent ${agents}` }, NOW)
            // RT.U2-13: no agent before this one had this folder.
            folders.set(claimFolder(sqlite, root, ID), agents)
            setSkillFor(sqlite, ID, SKILL.name, true, NOW)
            ticked = desk = agents
            const job = { title: `Of agent ${agents}`, prompt: 'x', schedule: 'every 1h' }
            createRepeating(sqlite, ID, { ...job, timezone: 'UTC' }, NOW)
          }
        } else if (op === 'remove') {
          if (live === null) continue
          noteRemoved(sqlite, ID, NOW)
          if (live === 'score') {
            removeScoreAgent(sqlite, ID, NOW)
            turnOffJobsOf(sqlite, ID, 'This agent was removed.', NOW)
            removeCodingAgent(sqlite, ID, NOW)
            sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(ID)
            // If its first row was a program's: nobody runs a removed agent, so only the name of the engine differs.
            owner = codingRow ?? 'score'
          } else if (live === 'hermes') {
            lifecycle(sqlite, 'removed', randomUUID())
            hidden = true
            if (readAgent(sqlite, ID)) project(sqlite, detail(ID))
          } else {
            removeCodingAgent(sqlite, ID, NOW)
            removeProfile(sqlite, ID, NOW)
            sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(ID)
          }
          leaveFolder(sqlite, ID, NOW)
          deleteRowsOf(sqlite, ID)
          removeAllTicks(sqlite, ID)
          live = null
          othersRow = codingRow !== null
          agents += 1
        } else if (live !== null) continue
        // The profile of an agent that was moved keeps the id for good, wherever it was removed.
        else if (moved !== null) continue
        else if (op.startsWith('add ')) {
          // A coding row keeps its id for good; 3.x already refused a second one.
          if (codingRow !== null) continue
          live = owner = codingRow = op.slice(4)
          storeAgent(world, ID, live)
          project(sqlite, detail(ID, live))
        } else {
          live = owner = 'hermes'
          if (op !== 'outside hermes profile') {
            lifecycle(
              sqlite,
              op === 'hermes setup stopped' ? 'needs_attention' : 'ready',
              randomUUID(),
            )
            hidden = false
          }
          // Score's own setup writes the projection with the lifecycle row, in one transaction.
          project(sqlite, detail(ID))
        }
      }
      // No note of an earlier agent is left for this one.
      expect(rowsOf(sqlite, ID).every(({ text }) => text === `Of agent ${agents}`)).toBe(true)
      const folder = folderOfAgent(sqlite, ID)
      if (live === null) expect([folder, rowsOf(sqlite, ID)]).toEqual([null, []])
      if (folder !== null) expect(folders.get(folder)).toBe(agents)
      // Nor a repeating job that would run: those of an earlier one are off and say why.
      for (const job of jobsOf(sqlite, ID))
        expect(job).toMatchObject(
          live === 'score' && job.title === `Of agent ${agents}`
            ? { enabled: true }
            : { enabled: false, pausedReason: 'This agent was removed.' },
        )
      // Nor a skill; one that was given stays while another engine runs the agent.
      expect(skillNamesOf(sqlite, ID)).toEqual(ticked === agents ? [SKILL.name] : [])
      // Nor a sign-in: the folder of one that is gone is deleted, at the latest at the next start, and never a living one's.
      const deleted = removedAgents(sqlite).includes(ID)
      if (desk >= 0) expect(deleted).toBe(desk !== agents)
      // The update. Hermes has a profile of that name whatever happened: the worst case.
      const hermes = recordingPort({ listAgents: [detail(ID)], listAgentDetails: [detail(ID)] })
      const coding = recordingCoding(
        live !== null && live !== 'hermes' && live !== 'score' ? [detail(ID, live)] : [],
      )
      const score = recordingScore(live === 'score' ? [detail(ID, live)] : [])
      const port = registryOver(world, hermes.port, coding.coding, score.score)
      const engine = owner === 'opencode' ? null : owner
      expect(engineOf(sqlite, ID)).toBe(engine)
      expect(isIdTaken(sqlite, ID)).toBe(codingRow !== null || moved !== null)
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
        [['make hermes profile', 'move or go back', 'remove']],
        [['outside hermes profile', 'move or go back', 'change engine', 'remove']],
        [['outside hermes profile', 'move or go back', 'move or go back', 'remove']],
        [['add claude-code', 'remove', 'make hermes profile', 'move or go back', 'remove']],
        [['add codex', 'remove', 'make hermes profile', 'move or go back', 'move or go back']],
      ],
    },
  )
})

setupCodingRuntime(undefined, hermesTeam)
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
