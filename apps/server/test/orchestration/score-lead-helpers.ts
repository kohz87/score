import { ORCH_ACKNOWLEDGEMENT_TEXT } from '@score/contract'
import { setTimeout as wait } from 'node:timers/promises'
import { patchScoreAgent } from '../../src/domain/score-agents/store.ts'
import { storeProfile } from '../engines/engines-helpers.ts'
import { workerHarness, type WorkerHarnessOptions } from '../helpers/worker-harness.ts'
import { AT } from '../score/engine-helpers.ts'
import { FOLDER } from '../score/gate-helpers.ts'
import { teamEngine, type TeamEngineOptions } from '../score/team-helpers.ts'

// A job led by a Score agent (RT.R3-11): the real executor and Score engine beside a Codex worker with the fake program.
// Remote mode is off, and no agent has a token.

export const LEAD = 'score-lead'
export const WORKER = 'score-builder'
export const CODER = 'coder'
/** Whether a turn's text is the one of the job's lead. */
export const isLead = (input: string): boolean => input.startsWith('You are the lead of')

export async function scoreLeadWorld(
  options: TeamEngineOptions & Pick<WorkerHarnessOptions, 'orchestrator'> = {},
) {
  let made!: ReturnType<typeof teamEngine>
  const h = await workerHarness({
    ...(options.orchestrator ? { orchestrator: options.orchestrator } : {}),
    score({ db, ingest, orch }) {
      // After a restart they are there already. The lead has no folder: it needs none.
      if (db.sqlite.prepare('SELECT 1 FROM agent_profiles WHERE id = ?').get(LEAD) === undefined) {
        for (const id of [LEAD, WORKER]) storeProfile(db, id, 'score')
        db.tx((sqlite) => patchScoreAgent(sqlite, WORKER, { workspace: FOLDER }, AT))
      }
      made = teamEngine({ db, ingest }, { ...options, orchestrator: orch })
      return made.engine
    },
  })
  h.addAgent(CODER, 'codex')
  const { requests, errors, capabilities, team } = made
  return {
    ...{ h, requests, errors, capabilities, team },
    /** Preflight, then the job, as the person starts it. */
    start: (overrides: Parameters<typeof h.create>[0] = {}) =>
      h.create({
        ...{ leadAgentId: LEAD, allowedAgents: [CODER, WORKER] },
        acknowledgement: { text: ORCH_ACKNOWLEDGEMENT_TEXT },
        ...overrides,
      }),
    /** Waits, and says what it saw when that was in vain. */
    async until(done: () => boolean, ms = 8000): Promise<void> {
      const end = Date.now() + ms
      while (!done()) {
        if (Date.now() > end)
          throw new Error(
            JSON.stringify({
              errors: [...errors, ...h.errors].map(String),
              jobs: h.rows('SELECT status, pause_reason FROM orchestrations'),
              attempts: h.rows('SELECT agent_id, state FROM orc_attempts'),
              runs: h.rows('SELECT profile, status, error FROM runs'),
            }),
          )
        await wait(20)
      }
    },
    status: (id: string) => h.orch.summary(id).status,
    steps: (id: string) => h.orch.snapshot(id).orchestration.stepsList,
  }
}
export type ScoreLeadWorld = Awaited<ReturnType<typeof scoreLeadWorld>>

/** Every row of every table as text, with the table's name. */
export function everyRow(h: ScoreLeadWorld['h']): { table: string; text: string }[] {
  const tables = h.rows<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  )
  return tables.flatMap(({ name }) =>
    h.rows(`SELECT * FROM "${name}"`).map((row) => ({
      table: name,
      text: JSON.stringify(row, (_, value: unknown) =>
        value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : value,
      ),
    })),
  )
}
