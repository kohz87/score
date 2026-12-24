import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { AgentDetailSchema } from '@score/contract'
import { closeRunApprovals } from '../domain/approval-runs.ts'
import { readAgent, readAgentNames, readAgentStyle } from '../domain/agents.ts'
import { terminalStatuses } from '../domain/engine/run-records.ts'
import { settleChange } from '../domain/engine-change/shared.ts'
import { completeRunMessage } from '../domain/message-runs.ts'
import { closeRunQuestions } from '../domain/questions.ts'
import { HERMES, isIdTaken, runtimeOfAgent } from '../engines/engine-of.ts'
import { exampleMembers, makeMember, type FakeMember } from './members.ts'

// A data folder of fake mode from before RT.R7-8: its agents were of a made-up Hermes that no longer runs. Each becomes an
// agent of Score with the same id, name, role and look, so its chats, boards, apps, tasks and files go on. What they ran
// stays a run of Hermes: a record.

const SavedSchema = z.object({
  detail: AgentDetailSchema.pick({ name: true, role: true, memory: true }).nullable(),
  soul: z.string(),
})
/** The persona of Score has this limit; Hermes' SOUL.md had a higher one. */
const PERSONA_MAX = 32_000

/** What the made-up Hermes had kept of an agent that the person made or changed. */
function savedOf(sqlite: DatabaseSync, id: string): z.infer<typeof SavedSchema> | null {
  const row = sqlite.prepare('SELECT state FROM fake_profiles WHERE name = ?').get(id) as
    { state: string } | undefined
  return row === undefined ? null : SavedSchema.parse(JSON.parse(row.state))
}

function memberOf(sqlite: DatabaseSync, id: string, name: string): FakeMember {
  const example = exampleMembers().find((member) => member.id === id)
  const saved = savedOf(sqlite, id)
  const shown = readAgent(sqlite, id)!
  const memory = saved?.detail?.memory ?? shown.memory
  return {
    ...{ id, name, role: shown.role, style: readAgentStyle(sqlite, id) ?? shown.style },
    persona: (saved?.soul ?? example?.persona ?? '').slice(0, PERSONA_MAX).toWellFormed(),
    instructions: example?.instructions ?? '',
    notes: memory.map(({ text, source }) => [source === 'About you' ? 'person' : 'work', text]),
  }
}

/** Asks and questions of the seeds wait for the person in every start; everything else that was open waits for nobody. */
const SEEDED = "(id LIKE 'seed!_run!_%' ESCAPE '!' OR id LIKE 'run!_sample!_%' ESCAPE '!')"

function endOldRuns(sqlite: DatabaseSync, at: string): void {
  const open = sqlite
    .prepare(
      `SELECT id FROM runs WHERE runtime = ? AND NOT ${SEEDED}
       AND status NOT IN (${terminalStatuses.map(() => '?').join(', ')})`,
    )
    .all(HERMES, ...terminalStatuses) as { id: string }[]
  for (const { id } of open) {
    sqlite
      .prepare(
        `UPDATE runs SET status = 'interrupted', ended_at = ?1, updated_at = ?1, version = version + 1 WHERE id = ?2`,
      )
      .run(at, id)
    completeRunMessage(sqlite, id, at, { status: 'interrupted', handoffs: false })
    closeRunQuestions(sqlite, id, at)
    closeRunApprovals(sqlite, id, at)
  }
}

/** Moves every agent that is still on Hermes, except the ones to keep there. Answers their ids. */
export function moveOldAgents(
  sqlite: DatabaseSync,
  keep: ReadonlySet<string>,
  at: string,
): string[] {
  const old = readAgentNames(sqlite).filter(
    ({ id }) => !keep.has(id) && runtimeOfAgent(sqlite, id) === HERMES && !isIdTaken(sqlite, id),
  )
  for (const { id, name } of old) {
    makeMember(sqlite, memberOf(sqlite, id, name), at)
    settleChange(sqlite, { agentId: id, from: HERMES, to: 'score' }, at)
  }
  endOldRuns(sqlite, at)
  return old.map(({ id }) => id)
}
