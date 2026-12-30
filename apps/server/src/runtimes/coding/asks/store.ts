import type { DatabaseSync } from 'node:sqlite'
import { SETTINGS_CHANGED } from '../../../domain/approval-runs.ts'
import { readApprovalRow, readDelivery, WITH_THE_RUN } from '../../../domain/approval-store.ts'
import { insertProgramApproval, mutate } from '../../../domain/approval-writes.ts'
import { runDraft } from '../../../domain/engine/run-records.ts'
import { approvalMessage, noteProgramHeard } from '../../../domain/message-runs.ts'
import { isSubagentSession, subagentDraft } from '../../../domain/subagent-rows.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import type { ListEntry } from '../long-work/list-rule.ts'
import { offerOnCard } from '../long-work/list-store.ts'
import { getCodingAgent } from '../store.ts'
import { setRun } from '../translate-runs.ts'
import type { Question } from './question-types.ts'

// What the database holds of a program's questions (RT.CC-11): the card, the answer to it, and the one row without which no
// "allow" goes out. The rules that must hold whatever this code does are triggers there (0150).

/** The turn that asks. */
export interface AskRun {
  runId: string
  agentId: string
  jobId: string
}
export interface Asked extends AskRun {
  toolUseId: string
  question: Question
}

/** "Always for this job" ends with the job, and at the latest after this: a chat's own job never closes. */
export const GRANT_HOURS = 12
const GRANT_ENDS = `until the job ends, ${GRANT_HOURS} hours at most`
/** In long work it lasts as long as the turn does; a trigger ends it with the run (0166). */
const GRANT_ENDS_LONG = 'until this long work ends'

export const requestIdOf = ({ runId, toolUseId }: Pick<Asked, 'runId' | 'toolUseId'>): string =>
  `${runId}:${toolUseId}`

/** The agent's level and folder. A turn started under others may not ask any more. */
export function settingsOf(sqlite: DatabaseSync, agentId: string): string | null {
  const agent = getCodingAgent(sqlite, agentId)
  return agent ? JSON.stringify([agent.permission, agent.workspace]) : null
}

const isOpen = (sqlite: DatabaseSync, { runId, agentId }: AskRun): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM runs WHERE id = ? AND profile = ? AND status IN ('running', 'waiting_for_approval')`,
    )
    .get(runId, agentId) !== undefined

/** The step the question is about, once the program's own stream has shown it; it says which subagent it belongs to. */
export const stepOf = (
  sqlite: DatabaseSync,
  { runId, toolUseId }: Pick<Asked, 'runId' | 'toolUseId'>,
): { parent_call_id: string | null } | undefined =>
  sqlite
    .prepare('SELECT parent_call_id FROM tool_calls WHERE run_id = ? AND call_id = ?')
    .get(runId, toolUseId) as { parent_call_id: string | null } | undefined

/** One card for the whole job, with one yes. */
const isForJob = ({ box }: Question): boolean => box === 'downloads'

/** For the chat: this command doesn't run in the box of its turn (decision 266). */
export const noteLeaving = (
  { sqlite }: { sqlite: DatabaseSync },
  runId: string,
  toolUseId: string,
) =>
  sqlite
    .prepare(
      'INSERT INTO coding_box_left (run_id, tool_use_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
    )
    .run(runId, toolUseId)

/** Puts the card there; no drafts when the run is over. */
export function putCard(
  sqlite: DatabaseSync,
  asked: Asked & {
    approvalId: string
    label: string
    folder: string
    long: boolean
    /** What "always for this agent" would add to its list. */
    entry: ListEntry | null
  },
  times: { now: string; at: string; expiresAt: string },
): DomainEventDraft[] {
  const { runId, agentId, jobId, toolUseId, approvalId, question } = asked
  const { now, at, expiresAt } = times
  if (!isOpen(sqlite, asked)) return []
  setRun(sqlite, runId, now, { status: 'waiting_for_approval' })
  const parent = stepOf(sqlite, asked)?.parent_call_id
  const subagent = parent ? `${runId}:${parent}` : null
  const from = subagent !== null && isSubagentSession(sqlite, subagent) ? subagent : null
  return [
    ...mutate(sqlite, at, {}, () => {
      insertProgramApproval(sqlite, {
        ...{ id: approvalId, agentId, runId, requestId: requestIdOf(asked) },
        ...{
          digest: question.digest,
          command: question.text,
          grant:
            (isForJob(question) ? null : question.grant) &&
            `${question.grant}, ${asked.long ? GRANT_ENDS_LONG : GRANT_ENDS}`,
        },
        description: `${question.title}\n${question.reason}`,
        place: { sandbox: 'local', network: true, folder: asked.folder },
        patternKeys: question.warnings,
        ...{ toolCallId: toolUseId, subagentId: from, createdAt: at, expiresAt },
      })
      sqlite
        .prepare(
          `INSERT INTO coding_asks (approval_id, run_id, agent_id, job_id, program, shown, words, hides, grant_key, box)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ...([approvalId, runId, agentId, jobId, asked.label, question.text] as const),
          ...([question.words, question.hides ? 1 : 0, question.grantKey] as const),
          question.box ?? null,
        )
      if (asked.entry) offerOnCard(sqlite, agentId, approvalId, asked.entry)
    }),
    runDraft(sqlite, runId),
    ...approvalMessage(sqlite, approvalId, at),
    // The program isn't silent: it waits for the person.
    ...noteProgramHeard(sqlite, runId, now, true),
    ...(from ? subagentDraft(sqlite, from) : []),
  ]
}

/** One card is over: the run goes on unless another still waits. */
export function goOn(
  sqlite: DatabaseSync,
  { runId, approvalId }: { runId: string; approvalId: string },
  now: string,
): DomainEventDraft[] {
  const from = readApprovalRow(sqlite, approvalId)?.hook_session_id
  const waits = sqlite
    .prepare("SELECT 1 FROM approvals WHERE run_id = ? AND phase = 'human_pending' LIMIT 1")
    .get(runId)
  const status = sqlite.prepare('SELECT status FROM runs WHERE id = ?').get(runId)?.['status']
  const goes =
    waits === undefined &&
    status === 'waiting_for_approval' &&
    setRun(sqlite, runId, now, { status: 'running' })
  return [...(goes ? [runDraft(sqlite, runId)] : []), ...(from ? subagentDraft(sqlite, from) : [])]
}

/** The program asks again for what a card that stayed already asks: it waits for the person once more. */
export const setAsking = (
  sqlite: DatabaseSync,
  runId: string,
  approvalId: string,
  now: string,
): DomainEventDraft[] =>
  readApprovalRow(sqlite, approvalId)?.status === 'pending' &&
  setRun(sqlite, runId, now, { status: 'waiting_for_approval' })
    ? [runDraft(sqlite, runId)]
    : []

/** The card stays, and the program works on without an answer (long work). */
export const goOnMeanwhile = (
  sqlite: DatabaseSync,
  runId: string,
  now: string,
): DomainEventDraft[] => {
  const { status } = sqlite.prepare('SELECT status FROM runs WHERE id = ?').get(runId) ?? {}
  const goes =
    status === 'waiting_for_approval' && setRun(sqlite, runId, now, { status: 'running' })
  return goes ? [runDraft(sqlite, runId)] : []
}

export type Seen = 'yes' | 'pending' | 'no' | 'expired' | 'changed' | 'stopped'

/** What the row says now. Everything counts as "no" but the one that says yes. */
export function look(
  sqlite: DatabaseSync,
  approvalId: string,
  asked: Asked,
  settings: string,
): Seen {
  if (!isOpen(sqlite, asked)) return 'stopped'
  const row = readApprovalRow(sqlite, approvalId)
  if (!row) return 'no'
  if (row.status === 'pending') return 'pending'
  if (row.status === 'expired') return 'expired'
  if (row.closed_reason === SETTINGS_CHANGED || settingsOf(sqlite, asked.agentId) !== settings)
    return 'changed'
  return row.status === 'approved' &&
    row.origin === 'score-agent' &&
    row.profile === asked.agentId &&
    row.run_id === asked.runId &&
    row.request_id === requestIdOf(asked) &&
    (row.decision_choice === 'once' || row.decision_choice === 'session') &&
    row.decision_by === 'you' &&
    row.closed_reason === null &&
    readDelivery(sqlite, approvalId)?.state === 'applied' &&
    row.command_digest === asked.question.digest
    ? 'yes'
    : 'no'
}

const recordAllow = (
  sqlite: DatabaseSync,
  { runId, toolUseId, question }: Asked,
  by: 'approval' | 'grant',
  approvalId: string,
  at: string,
) =>
  sqlite
    .prepare(
      `INSERT INTO coding_allows (run_id, tool_use_id, digest, grant_key, allowed_by, approval_id, at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(runId, toolUseId, question.digest, question.grantKey, by, approvalId, at)

/** For the caller's `durableTx`: the answer is read again, and the "allow" is on disk before the program hears it. */
export function allowByCard(
  sqlite: DatabaseSync,
  asked: Asked,
  card: { approvalId: string; settings: string; mayGrant: boolean; long: boolean },
  at: string,
): Exclude<Seen, 'pending'> {
  const seen = look(sqlite, card.approvalId, asked, card.settings)
  if (seen !== 'yes') return seen === 'pending' ? 'no' : seen
  recordAllow(sqlite, asked, 'approval', card.approvalId, at)
  const { decision_choice: choice } = readApprovalRow(sqlite, card.approvalId)!
  const { agentId, jobId, question } = asked
  const long = card.long && !isForJob(question)
  if (
    (choice === 'session' || isForJob(question)) &&
    question.grant !== null &&
    card.mayGrant &&
    jobIsOpen(sqlite, jobId)
  ) {
    const ends = long
      ? WITH_THE_RUN
      : new Date(Date.parse(at) + GRANT_HOURS * 3_600_000).toISOString()
    // One whose time is over makes room for the new one.
    sqlite
      .prepare(
        `UPDATE coding_grants SET ended_at = ?1
         WHERE agent_id = ?2 AND job_id = ?3 AND grant_key = ?4 AND ended_at IS NULL AND ends_at <= ?1`,
      )
      .run(at, agentId, jobId, question.grantKey)
    sqlite
      .prepare(
        `INSERT INTO coding_grants (approval_id, agent_id, job_id, grant_key, created_at, ends_at, of_run) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (agent_id, job_id, grant_key) WHERE ended_at IS NULL DO NOTHING`,
      )
      .run(card.approvalId, agentId, jobId, question.grantKey, at, ends, long ? asked.runId : null)
  }
  return 'yes'
}

const jobIsOpen = (sqlite: DatabaseSync, jobId: string): boolean =>
  sqlite
    .prepare(
      "SELECT 1 FROM jobs WHERE id = ? AND state != 'closed' AND closed_at IS NULL AND deleted_at IS NULL",
    )
    .get(jobId) !== undefined

/** For the caller's `durableTx`: whether the person allowed exactly this for the job before. */
export function allowByGrant(sqlite: DatabaseSync, asked: Asked, at: string): boolean {
  if (asked.question.grant === null) return false
  if (!isOpen(sqlite, asked) || !jobIsOpen(sqlite, asked.jobId)) return false
  const grant = sqlite
    .prepare(
      `SELECT approval_id FROM coding_grants
       WHERE agent_id = ?1 AND job_id = ?2 AND grant_key = ?3 AND ended_at IS NULL AND created_at <= ?4 AND ends_at > ?4`,
    )
    .get(asked.agentId, asked.jobId, asked.question.grantKey, at) as
    { approval_id: string } | undefined
  if (!grant) return false
  recordAllow(sqlite, asked, 'grant', grant.approval_id, at)
  return true
}

/** The chat was taken back: what was allowed in it may have been a part of that. */
export const endGrantsOfJob = (sqlite: DatabaseSync, agentId: string, jobId: string, at: string) =>
  sqlite
    .prepare(
      'UPDATE coding_grants SET ended_at = ? WHERE agent_id = ? AND job_id = ? AND ended_at IS NULL',
    )
    .run(at, agentId, jobId)
