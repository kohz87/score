import type { DatabaseSync } from 'node:sqlite'
import { ORCH_ACKNOWLEDGEMENT_TEXT, WorkflowRunCreateSchema } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import { writeAgentStyle } from '../../domain/agents.ts'
import { insertProvider } from '../../domain/model-providers.ts'
import type { Orchestrator } from '../../domain/orchestration/executor.ts'
import { createRepeating } from '../../domain/repeating/store.ts'
import { addRow } from '../../domain/score-agents/memory-rows.ts'
import { insertScoreAgent, patchScoreAgent } from '../../domain/score-agents/store.ts'
import { createTask, moveTask } from '../../domain/score-tasks/store.ts'
import { parseSkill } from '../../domain/skills/parse.ts'
import { getSkill, putSkill, setSkillFor } from '../../domain/skills/store.ts'
import { createWorkflow } from '../../domain/workflows/definitions.ts'
import { isIdTaken } from '../../engines/engine-of.ts'
import type { KnowledgeVault } from '../../knowledge/vault.ts'
import { McpAccessStore } from '../../mcp/access.ts'
import type { EnginePort } from '../../engines/registry.ts'
import { iso } from '../team-seed-helpers.ts'
import { seedApps, type AppSampleDeps } from './seed-apps.ts'
import { seedSamples, type SampleDeps } from './seed-samples.ts'
import { seedWorkStatus } from './seed-work-status.ts'
import { NOTE_FOLDERS, SAMPLE_FILE, SAMPLE_NOTES } from './sample-notes.ts'
import { SAMPLE_WORKFLOWS } from './sample-workflows.ts'

// RT.R4-10: work to look at beside the sample chats: workflows with a run each, notes, tasks, repeating jobs and an agent of
// Score's own. As the chats (seed-samples.ts) only with SCORE_DEMO_SAMPLES=1 in fake mode, and once in a data folder; its
// mark is its own, so a folder that has the chats already gets these too.

const MARK = 'demo_samples_work'
const TESTER = 'tester'
const MODELS = 'sample-models'
/** Their made-up browsers start with their first page. */
const WITH_SCREEN = ['builder', 'designer', 'reviewer']
const HOUR = 3_600_000

const SKILL = `---
name: release-notes
description: Use it when you write or check the notes of a release.
---
# Release notes

1. Read what changed, then write it for the person who uses it.
2. One line for each change, the most useful first.
3. Leave out what nobody can see.

The words we use are in \`words.md\`.
`
const WORDS = 'Say "chat", not "session". Say "agent", not "bot". Say "job", not "cron".\n'

/** An agent on Score's own engine, its models made up. Null when somebody else has that name. */
function seedTester(sqlite: DatabaseSync, at: string): string | null {
  if (isIdTaken(sqlite, TESTER)) return null
  // Nothing listens there, and the providers of fake mode never ask it.
  const provider = {
    ...{ id: MODELS, kind: 'openai-compatible' as const, label: 'Made-up models' },
    ...{ baseUrl: 'http://127.0.0.1:9/v1', local: true, pricing: 'none' as const },
  }
  insertProvider(sqlite, provider, at)
  const model = { providerId: MODELS, model: 'fake-large' }
  const words = { id: TESTER, name: 'tester', role: 'Tries things out and says what broke' }
  insertScoreAgent(sqlite, { ...words, model, effort: null, fallbacks: [] }, at)
  writeAgentStyle(sqlite, TESTER, { color: '#2F6BFF', shape: 'square' }, at)
  const note = (about: 'work' | 'person', text: string) =>
    addRow(sqlite, { agentId: TESTER, about, text }, at)
  note(
    'work',
    'The export is slow for teams with more than 10,000 events. Try it with a large one.',
  )
  note('person', 'Wants the steps to repeat a fault first, then the guess at its cause.')
  const skill = parseSkill([
    { path: 'SKILL.md', text: SKILL },
    { path: 'words.md', text: WORDS },
  ])
  if (!skill.ok) throw new Error(skill.text)
  if (!getSkill(sqlite, skill.name)) putSkill(sqlite, skill, undefined, at)
  setSkillFor(sqlite, TESTER, skill.name, true, at)
  return TESTER
}

function seedTasks(sqlite: DatabaseSync, worker: string, nowMs: number): void {
  const task = (hours: number, title: string, assignee: string, body: string, after?: string) =>
    createTask(
      sqlite,
      {
        ...{ title, assignee, body, dependsOn: after ? [after] : [] },
        ...{ createdBy: 'you', origin: 'person', wanted: false },
      },
      iso(nowMs - hours * HOUR),
    ).task.id
  const move = (hours: number, id: string, name: Parameters<typeof moveTask>[2], text?: string) =>
    moveTask(sqlite, id, name, iso(nowMs - hours * HOUR), { ...(text ? { text } : {}) })

  const done = task(50, 'Draw the empty state', 'designer', 'One line, no picture.')
  move(26, done, 'complete', 'Drawn and agreed.')
  const looked = task(30, 'Try the export with a large team', worker, 'More than 10,000 events.')
  move(3, looked, 'request_review', 'It takes 40 seconds, but every row is there. Good enough?')
  const stuck = task(28, 'Check the links in the notes', 'reviewer', 'List the broken ones.')
  move(2, stuck, 'block', 'Two links need a sign-in I don’t have. Shall I leave them out?')
  // `[fake:hold]`: the made-up agent goes on with it until somebody stops it. Not builder, who answers comments in Code.
  const doing = task(
    1,
    'Fix the same mistake in the audit log',
    'designer',
    'As in the feed. [fake:hold]',
  )
  move(1, doing, 'start')
  task(1, 'Write the notes of release 2.4', worker, 'For people who use it.', doing)
}

function seedJobs(sqlite: DatabaseSync, worker: string, nowMs: number): void {
  const at = iso(nowMs)
  const zone = { timezone: 'UTC' }
  createRepeating(
    sqlite,
    worker,
    { title: 'Morning summary', prompt: 'Sum up what happened yesterday.', ...zone, schedule: '0 8 * * 1-5' }, // prettier-ignore
    at,
  )
  createRepeating(
    sqlite,
    'reviewer',
    { title: 'Weekly review of open tasks', prompt: 'Which tasks wait for nobody?', ...zone, schedule: '0 9 * * 1' }, // prettier-ignore
    at,
  )
}

/** Never over what is there: a note the person changed or moved stays as they left it. */
async function seedNotes(vault: KnowledgeVault): Promise<void> {
  const unlessThere = (error: unknown) => {
    if ((error as { status?: unknown }).status !== 409) throw error
  }
  for (const folder of NOTE_FOLDERS) await vault.createFolder(folder).catch(unlessThere)
  await vault.docs.upload(SAMPLE_FILE.path, Buffer.from(SAMPLE_FILE.text), 'ask').catch(unlessThere)
  for (const [path, body] of Object.entries(SAMPLE_NOTES))
    await vault.writeNote(path, { body, etag: null }).catch(unlessThere)
}

export interface WorkSampleDeps {
  db: ScoreDb
  port: Pick<EnginePort, 'engines'>
  orchestrator: Pick<Orchestrator, 'createWorkflowRun' | 'workflowPreflight'>
  vault: KnowledgeVault | undefined
  /** The vault is thrown away with every stop of the server, so its notes are written at every start. */
  vaultIsNew: boolean
}

/** Resolves with whether the work was stored now (false: this data folder has or had it). */
export async function seedWorkSamples(deps: WorkSampleDeps, nowMs = Date.now()): Promise<boolean> {
  const { db, port, orchestrator, vault, vaultIsNew } = deps
  const seeded = db.sqlite.prepare('SELECT 1 FROM meta WHERE key = ?').get(MARK) !== undefined
  if (vault && (vaultIsNew || !seeded)) await seedNotes(vault)
  if (seeded) return false
  const at = iso(nowMs)
  const { made, flows } = db.tx((sqlite) => {
    sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(MARK, at)
    const made = seedTester(sqlite, at)
    for (const id of WITH_SCREEN) patchScoreAgent(sqlite, id, { screen: true }, at)
    seedTasks(sqlite, made ?? 'designer', nowMs)
    seedJobs(sqlite, made ?? 'designer', nowMs)
    return { made, flows: SAMPLE_WORKFLOWS.map((flow) => createWorkflow(sqlite, flow, at)) }
  })
  // Without it the agent can't say itself how a task ends.
  if (made) new McpAccessStore(db).patch(made, { enabled: true, writesEnabled: true })
  const agents = await port.engines.listAgents()
  for (const { workflowId, version } of flows) {
    const { mapping } = await orchestrator.workflowPreflight(workflowId, version, agents)
    await orchestrator.createWorkflowRun(
      WorkflowRunCreateSchema.parse({
        ...{ workflowId, version, inputs: {} },
        agentMap: mapping.map(({ agentId, incarnation }) => ({ agentId, incarnation })),
        ...{ unknownSpend: 'continue', acknowledgement: { text: ORCH_ACKNOWLEDGEMENT_TEXT } },
      }),
      agents,
    )
  }
  return true
}

/** Everything SCORE_DEMO_SAMPLES=1 shows: the chats, the work, then the apps, one of them by the agent made with the work. */
export type DemoDeps = WorkSampleDeps & AppSampleDeps & SampleDeps
export async function seedDemo(deps: DemoDeps): Promise<void> {
  seedSamples(deps)
  seedWorkStatus(deps.db)
  await seedWorkSamples(deps)
  await seedApps(deps)
}
