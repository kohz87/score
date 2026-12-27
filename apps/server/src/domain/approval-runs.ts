import type { ApprovalChoice } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { eachRow, eachWritten, type Troubles } from '../db/row-by-row.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { redactBounded } from '../redact.ts'
import { approvalMessage } from './message-runs.ts'
import { endLists } from './approval-lists.ts'
import {
  patchApproval,
  readApprovalRow,
  touchedApprovalIds,
  type ApprovalReadOptions,
} from './approval-store.ts'
import { IdSchema } from './approval-schemas.ts'
import { byRequest, replaySignals } from './approval-signals.ts'
import { insertApproval, mutate, recordChoice } from './approval-writes.ts'

export function requestRunApproval(
  sqlite: DatabaseSync,
  req: {
    profile: string
    runId: string
    requestId: string
    command: string
    description: string
    choices: ApprovalChoice[]
    patternKeys?: string[]
    expiresAt?: string
    id?: string
  },
  at: string,
  options: ApprovalReadOptions = {},
): DomainEventDraft[] {
  const drafts = mutate(sqlite, at, options, () => {
    const row = byRequest(sqlite, req.profile, req.runId, req.requestId)
    // Hermes can't ask again, or in other words, for what a Score agent asks.
    if (row?.origin === 'score-agent') return
    if (!row) {
      insertApproval(sqlite, {
        id: req.id ?? randomUUID(),
        origin: 'score-run',
        stage: 'human',
        target_kind: 'run_request',
        visible: 1,
        profile: req.profile,
        session_key: req.runId,
        run_id: req.runId,
        request_id: req.requestId,
        surface: 'run-sse',
        command: req.command,
        description: req.description,
        choices: req.choices,
        pattern_keys: req.patternKeys ?? [],
        created_at: at,
        ...(req.expiresAt ? { expires_at: req.expiresAt } : {}),
      })
    } else
      patchApproval(
        sqlite,
        row.id,
        {
          visible: 1,
          origin: 'score-run',
          target_kind: 'run_request',
          run_id: req.runId,
          choices: req.choices,
          command: redactBounded(req.command, 2048),
          description: redactBounded(req.description, 2048),
          pattern_keys: req.patternKeys ?? row.pattern_keys,
          ...(req.expiresAt ? { expires_at: req.expiresAt } : {}),
        },
        at,
      )
    replaySignals(sqlite, touchedApprovalIds(sqlite), at)
  })
  return [
    ...drafts,
    ...drafts.flatMap((draft) =>
      draft.type === 'approval.requested' ? approvalMessage(sqlite, draft.data.id, at) : [],
    ),
  ]
}
export function respondRunApproval(
  sqlite: DatabaseSync,
  profile: string,
  runId: string,
  requestId: string,
  choice: ApprovalChoice,
  at: string,
): DomainEventDraft[] {
  return mutate(sqlite, at, {}, () => {
    const row = byRequest(sqlite, profile, runId, requestId)
    if (row) recordChoice(sqlite, row.id, choice, at)
  })
}
/** Where the agent works was changed: what waits was asked for the old place. Told apart from the person's "no". */
export const SETTINGS_CHANGED = 'settings_changed'
/** The main agent's rule for what it asks is Never by now (RT.U5-1). */
export const RULE_NEVER = 'rule_never'
const OF_SCORE_AGENT = "profile = ? AND origin = 'score-agent'"
const OF_SHARED_BROWSER = "origin = 'score-agent' AND json_extract(place, '$.kind') = ?"
const OF_ITS_BROWSER = `${OF_SCORE_AGENT} AND json_extract(place, '$.kind') IN ('desk', 'shared-desk')`
/** Ends the approvals that still wait and fit `which`, a condition with one value. One that was answered stays as it is. */
function closeWaiting(
  sqlite: DatabaseSync,
  which:
    | 'id = ?'
    | 'run_id = ?'
    | typeof OF_SCORE_AGENT
    | typeof OF_ITS_BROWSER
    | typeof OF_SHARED_BROWSER,
  value: string,
  reason:
    | 'run_ended'
    | 'expired'
    | 'cancelled'
    | 'call_ended'
    | typeof SETTINGS_CHANGED
    | typeof RULE_NEVER,
  at: string,
  also: () => void = () => undefined,
): DomainEventDraft[] {
  return mutate(sqlite, at, {}, () => {
    const waiting = sqlite
      .prepare(
        `SELECT id FROM approvals WHERE phase IN ('guardian_evaluating', 'human_pending') AND ${which}`,
      )
      .all(value)
    for (const { id } of z.array(IdSchema).parse(waiting))
      patchApproval(sqlite, id, { closed_reason: reason, closed_at: at }, at)
    also()
  })
}
export const closeRunApprovals = (sqlite: DatabaseSync, runId: string, at: string) =>
  closeWaiting(sqlite, 'run_id = ?', runId, 'run_ended', at, () => endLists(sqlite, runId))
const EXPIRED = `SELECT id FROM approvals WHERE phase IN ('guardian_evaluating', 'human_pending') AND expires_at <= ?`
const approvalName = (id: string) => `Approval ${id}`
const expiredIds = (sqlite: DatabaseSync, at: string) =>
  sqlite
    .prepare(EXPIRED)
    .all(at)
    .map(({ id }) => String(id))
/** Whether `expireApprovals` has something to do. One that can't be read stays as it is. */
export const someExpired = (sqlite: DatabaseSync, at: string, troubles?: Troubles): boolean =>
  eachRow(expiredIds(sqlite, at), approvalName, (id) => [readApprovalRow(sqlite, id)], troubles)
    .length > 0
/** Each by itself, so that one that can't be read keeps no other open. */
export const expireApprovals = (sqlite: DatabaseSync, at: string, troubles?: Troubles) =>
  eachWritten(
    sqlite,
    expiredIds(sqlite, at),
    approvalName,
    (id) => closeWaiting(sqlite, 'id = ?', id, 'expired', at),
    troubles,
  )
export const closeAgentApprovals = (sqlite: DatabaseSync, agentId: string, at: string) =>
  closeWaiting(sqlite, OF_SCORE_AGENT, agentId, SETTINGS_CHANGED, at)
/** Its screen was turned off: only the cards of a browser, its own or the shared one. */
export const closeBrowserApprovals = (sqlite: DatabaseSync, agentId: string, at: string) =>
  closeWaiting(sqlite, OF_ITS_BROWSER, agentId, SETTINGS_CHANGED, at)
/** The shared browser was turned off: every agent's cards for it. */
export const closeSharedBrowserApprovals = (sqlite: DatabaseSync, at: string) =>
  closeWaiting(sqlite, OF_SHARED_BROWSER, 'shared-desk', SETTINGS_CHANGED, at)
/** Only this one: its time is over, or nobody waits for its answer any more. */
export const closeApproval = (
  sqlite: DatabaseSync,
  id: string,
  reason: 'expired' | 'cancelled' | 'call_ended' | typeof SETTINGS_CHANGED | typeof RULE_NEVER,
  at: string,
) => closeWaiting(sqlite, 'id = ?', id, reason, at)
