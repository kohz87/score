import { isSubagentSession } from './subagent-rows.ts'
import {
  ApprovalChoiceSchema,
  ApprovalPlaceSchema,
  ApprovalSchema,
  type Approval,
  ApprovalClosedReasonSchema,
} from '@score/contract'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { listView } from './approval-list-view.ts'
import { actionableHistoryId } from './ownership.ts'
import { kanbanAttemptsEnabled } from './kanban-attempts.ts'
import { programKnown } from '../runtimes/coding/long-work/list-rule.ts'
import { taskOfRun } from './score-tasks/belongs.ts'

/** A card or an "always" of long work (LW-2) has no time of its own: it ends with its run. The table wants a time, so this one. */
export const WITH_THE_RUN = '9999-12-31T23:59:59.999Z'

const jsonStrings = z.string().transform((value) => z.array(z.string()).parse(JSON.parse(value)))
export const ApprovalRowSchema = z.object({
  id: z.string(),
  origin: ApprovalSchema.shape.origin,
  stage: z.enum(['guardian', 'human']),
  target_kind: z.enum([
    'run_request',
    'gateway_request',
    'transport',
    'kanban_grant',
    'none',
    'score_tool',
  ]),
  visible: z.int().min(0).max(1),
  profile: z.string(),
  session_key: z.string(),
  run_id: z.string().nullable(),
  request_id: z.string().nullable(),
  transport_request_id: z.string().nullable(),
  producer_id: z.string().nullable(),
  producer_incarnation: z.string().nullable(),
  gate_id: z.string().nullable(),
  tool_call_id: z.string().nullable(),
  turn_id: z.string().nullable(),
  hook_session_id: z.string().nullable(),
  surface: z.string(),
  coalesced: z.int().min(0).max(1),
  linked_to: z.string().nullable(),
  kanban_task_id: z.string().nullable(),
  kanban_run_id: z.int().nullable(),
  kanban_history_id: z.string().nullable().default(null),
  command: z.string(),
  command_digest: z.string().nullable(),
  description: z.string(),
  pattern_keys: jsonStrings,
  choices: z.string().transform((v) => z.array(ApprovalChoiceSchema).parse(JSON.parse(v))),
  guardian_verdict: z.enum(['approve', 'deny', 'escalate']).nullable(),
  decision_choice: ApprovalChoiceSchema.nullable(),
  decision_by: ApprovalSchema.shape.decision.unwrap().shape.by.nullable(),
  decided_at: z.iso.datetime().nullable(),
  closed_reason: z.string().nullable(),
  closed_at: z.iso.datetime().nullable(),
  tool_outcome: z.enum(['ok', 'blocked', 'error']).nullable(),
  phase: ApprovalSchema.shape.phase,
  status: ApprovalSchema.shape.status,
  blocking: z.string().nullable(),
  created_at: z.iso.datetime(),
  expires_at: z.iso.datetime().nullable(),
  updated_at: z.iso.datetime(),
  version: z.int().nonnegative(),
  /** Of a Score agent's approval only: where the call was asked to run, and what "session" covers. */
  place: z
    .string()
    .transform((value) => {
      const place = ApprovalPlaceSchema.parse(JSON.parse(value))
      return { ...place, folder: place.folder || null }
    })
    .nullable()
    .default(null),
  grant_text: z.string().nullable().default(null),
})
export type ApprovalRow = z.infer<typeof ApprovalRowSchema>
export const DeliveryRowSchema = z.object({
  id: z.string(),
  approval_id: z.string(),
  choice: ApprovalChoiceSchema,
  note: z.string().nullable(),
  route: z.enum(['port', 'bridge']),
  producer_id: z.string().nullable(),
  state: z.enum(['intent', 'delivering', 'applied', 'not_pending', 'failed', 'unknown']),
  maybe_applied: z.int().min(0).max(1),
  cycle: z.int().positive(),
  cycle_attempts: z.int().nonnegative(),
  lease_id: z.string().nullable(),
  lease_until: z.int().nullable(),
  next_attempt_at: z.int().nullable(),
  error: z.string().nullable(),
  created_at: z.iso.datetime(),
  updated_at: z.iso.datetime(),
})
export type DeliveryRow = z.infer<typeof DeliveryRowSchema>
export interface ApprovalReadOptions {
  now?: number
  disabled?: readonly string[]
}

export function readApprovalRow(sqlite: DatabaseSync, id: string): ApprovalRow | undefined {
  const value = sqlite.prepare('SELECT * FROM approvals WHERE id = ?').get(id)
  return value === undefined ? undefined : ApprovalRowSchema.parse(value)
}
export function readDelivery(sqlite: DatabaseSync, approvalId: string): DeliveryRow | undefined {
  const value = sqlite
    .prepare('SELECT * FROM approval_deliveries WHERE approval_id = ?')
    .get(approvalId)
  return value === undefined ? undefined : DeliveryRowSchema.parse(value)
}

/** A Score approval that ended without an answer takes none any more; the database refuses one too (0118). */
export function closedUnanswered(
  row: Pick<ApprovalRow, 'origin' | 'closed_reason' | 'decision_choice'>,
): boolean {
  return row.origin === 'score-agent' && row.closed_reason !== null && row.decision_choice === null
}

/** Why it ended without an answer. What ended its run is read from the run, so a card says "stopped" only when it was. */
function closedReasonOf(sqlite: DatabaseSync, row: ApprovalRow): Approval['closedReason'] {
  if (!closedUnanswered(row)) return undefined
  if (row.closed_reason === 'run_ended') {
    const run = sqlite.prepare('SELECT status FROM runs WHERE id = ?').get(row.run_id)
    if (run?.['status'] === 'cancelled') return 'stopped'
    if (run?.['status'] === 'interrupted') return 'restarted'
  }
  return ApprovalClosedReasonSchema.safeParse(row.closed_reason).data
}

export function deriveApproval(
  row: Pick<
    ApprovalRow,
    | 'stage'
    | 'linked_to'
    | 'guardian_verdict'
    | 'decision_choice'
    | 'closed_reason'
    | 'tool_outcome'
  >,
  delivery: DeliveryRow['state'] | 'none' = 'none',
): Pick<Approval, 'phase' | 'status'> {
  if (row.stage === 'guardian') {
    if (row.linked_to) return { phase: 'escalated', status: 'withdrawn' }
    if (row.guardian_verdict === 'approve' || row.guardian_verdict === 'deny')
      return { phase: 'decided', status: row.guardian_verdict === 'deny' ? 'denied' : 'approved' }
  } else if (row.decision_choice) {
    return {
      phase: row.tool_outcome === 'ok' ? 'executed' : row.tool_outcome ? 'blocked' : 'decided',
      status: row.decision_choice === 'deny' ? 'denied' : 'approved',
    }
  }
  if (row.closed_reason) {
    if (['timeout', 'expired'].includes(row.closed_reason))
      return { phase: 'expired', status: 'expired' }
    return {
      phase: 'withdrawn',
      status:
        ['superseded', 'run_ended'].includes(row.closed_reason) &&
        ['delivering', 'unknown'].includes(delivery)
          ? 'unknown'
          : 'withdrawn',
    }
  }
  return {
    phase: row.stage === 'guardian' ? 'guardian_evaluating' : 'human_pending',
    status: 'pending',
  }
}

export function routeFeature(row: ApprovalRow): string | undefined {
  return row.target_kind === 'run_request'
    ? 'score-runs'
    : row.target_kind === 'gateway_request'
      ? 'gateway-approvals'
      : row.target_kind === 'score_tool'
        ? // Never in Hermes' list of disabled features.
          'score-agents'
        : undefined
}
export function actionable(
  sqlite: DatabaseSync,
  row: ApprovalRow,
  options: ApprovalReadOptions = {},
): boolean {
  const { now = Date.now(), disabled = [] } = options
  const delivery = readDelivery(sqlite, row.id)
  if (
    !row.visible ||
    row.stage !== 'human' ||
    row.phase !== 'human_pending' ||
    !row.request_id ||
    row.coalesced ||
    (row.expires_at && Date.parse(row.expires_at) <= now) ||
    (delivery && !(delivery.state === 'failed' && !delivery.maybe_applied))
  )
    return false
  const feature = routeFeature(row)
  if (!feature || disabled.includes(feature)) return false
  if (row.target_kind === 'score_tool')
    // Score's own run says it alone: no producer is asked.
    return (
      sqlite
        .prepare(
          `SELECT 1 FROM runs WHERE id = ? AND profile = ?
             AND (runtime = 'score' OR EXISTS (SELECT 1 FROM coding_asks WHERE approval_id = ?))
             AND status IN ('queued', 'running', 'waiting_for_approval')`,
        )
        .get(row.run_id, row.profile, row.id) !== undefined
    )
  if (row.target_kind === 'run_request') {
    const value = sqlite
      .prepare('SELECT profile, origin, status FROM runs WHERE id = ?')
      .get(row.run_id ?? '')
    if (!value) return false
    const run = z
      .object({ profile: z.string(), origin: z.string(), status: z.string() })
      .parse(value)
    return (
      run.profile === row.profile &&
      run.origin === 'score' &&
      ['queued', 'running', 'waiting_for_approval'].includes(run.status)
    )
  }
  const value = sqlite
    .prepare('SELECT gateway_approvals, last_seen_at FROM producers WHERE id = ?')
    .get(row.producer_id ?? '')
  if (!value) return false
  const producer = z
    .object({ gateway_approvals: z.int(), last_seen_at: z.iso.datetime() })
    .parse(value)
  return producer.gateway_approvals === 1 && Date.parse(producer.last_seen_at) >= now - 120_000
}
export function deliverable(row: ApprovalRow, delivery: DeliveryRow, now: number): boolean {
  return (
    row.phase === 'human_pending' &&
    (!row.expires_at || Date.parse(row.expires_at) > now) &&
    (delivery.route === 'port' ||
      (delivery.producer_id !== null && delivery.producer_id === row.producer_id))
  )
}
/**
 * The task a Kanban denial points at. With attempts on, a denial resolves to a task only when both are owned by the
 * lineage Score follows now; an unqualified or historical denial never authorizes task actions.
 */
function denialTaskRefs(
  sqlite: DatabaseSync,
  row: ApprovalRow,
): { kind: 'task'; taskId: string }[] {
  const ref = [{ kind: 'task' as const, taskId: row.kanban_task_id! }]
  if (!kanbanAttemptsEnabled()) return ref
  const history = actionableHistoryId(sqlite)
  if (history === null || row.kanban_history_id !== history) return []
  const task = sqlite
    .prepare('SELECT history_id FROM task_projections WHERE id = ?')
    .get(row.kanban_task_id!) as { history_id: string | null } | undefined
  return task?.history_id === history ? ref : []
}

/**
 * The rooms an approval belongs to: the room its run answers in, the room that holds its card and, when that is the
 * hidden room of a job's run, the chat the job is in, where the person answers it. One rule for the refs the approval
 * carries, the sidebar and the room stage, so they cannot disagree. Empty means no room (a gateway approval).
 */
export function approvalRoomIds(
  sqlite: DatabaseSync,
  approvalId: string,
  runId: string | null,
): string[] {
  const rows = z.array(z.object({ room_id: z.string() })).parse(
    sqlite
      .prepare(
        `WITH own (room_id) AS (SELECT room_id FROM messages WHERE id = ? AND deleted_at IS NULL
           UNION SELECT room_id FROM message_runs WHERE run_id = ?)
         SELECT room_id FROM own
           UNION SELECT j.room_id FROM own JOIN orchestrations o ON o.room_id = own.room_id
             JOIN jobs j ON j.recipe_ref = o.id AND j.deleted_at IS NULL`,
      )
      .all(`approval:${approvalId}`, runId ?? ''),
  )
  return rows.map((row) => row.room_id).sort()
}

const AskRow = z.object({
  program: z.string(),
  shown: z.string(),
  words: z.string().nullable(),
  hides: z.int().transform((value) => value === 1),
  box: z.enum(['leaves', 'downloads', 'stays']).nullable(),
  // What "always for this agent" would add to its list (decision 245).
  command: z.string().nullable(),
  folder: z.string().nullable(),
})
/** What a coding program asked, whole: the row of the approval holds only the beginning of a long one. */
function askOf(sqlite: DatabaseSync, id: string) {
  const row = sqlite
    .prepare(
      `SELECT program, shown, words, hides, box, l.command, l.folder FROM coding_asks c
       LEFT JOIN coding_ask_commands l ON l.approval_id = c.approval_id WHERE c.approval_id = ?`,
    )
    .get(id)
  return row === undefined ? null : AskRow.parse(row)
}

export function approvalView(
  sqlite: DatabaseSync,
  row: ApprovalRow,
  options: ApprovalReadOptions = {},
): Approval {
  const closedReason = closedReasonOf(sqlite, row)
  const target = row.linked_to ? readApprovalRow(sqlite, row.linked_to) : undefined
  // A task Score keeps waits in Needs you while a card of its work is open (RT.R5-5).
  const ask = row.origin === 'score-agent' ? askOf(sqlite, row.id) : null
  const list = row.origin === 'score-agent' ? listView(sqlite, row.id) : undefined
  const scoreTask = row.run_id && !row.kanban_task_id ? taskOfRun(sqlite, row.run_id) : null
  return ApprovalSchema.parse({
    id: row.id,
    origin: row.origin,
    phase: row.phase,
    status: row.status,
    actionable: actionable(sqlite, row, options),
    linkedTo: target?.visible ? target.id : null,
    agentId: row.profile,
    ...(row.hook_session_id !== null && isSubagentSession(sqlite, row.hook_session_id)
      ? { subagentId: row.hook_session_id }
      : {}),
    title: (row.description.split('\n')[0] || row.pattern_keys[0] || '').slice(0, 120),
    command: ask?.shown ?? row.command,
    cwd: null,
    description: row.description,
    choices: row.choices,
    // As it was asked, never the agent's settings of now.
    ...(row.place ? { sandbox: row.place, grant: row.grant_text || null } : {}),
    ...(ask ? { program: { ...ask, name: ask.program, box: ask.box ?? undefined } } : {}),
    ...(ask?.command
      ? { forAgent: { command: ask.command, folder: ask.folder, known: programKnown(ask.command) } }
      : {}),
    ...(list ? { list } : {}),
    ...(closedReason ? { closedReason } : {}),
    createdAt: row.created_at,
    expiresAt: row.expires_at === WITH_THE_RUN ? null : row.expires_at,
    decision:
      row.decision_choice && row.decision_by && row.decided_at
        ? { choice: row.decision_choice, by: row.decision_by, at: row.decided_at }
        : null,
    delivery: readDelivery(sqlite, row.id)?.state ?? 'none',
    blocking: row.blocking,
    refs: [
      ...(row.kanban_task_id
        ? denialTaskRefs(sqlite, row)
        : row.run_id
          ? [{ kind: 'run' as const, runId: row.run_id }]
          : []),
      ...(scoreTask ? [{ kind: 'task' as const, taskId: scoreTask }] : []),
      ...approvalRoomIds(sqlite, row.id, row.run_id).map((roomId) => ({
        kind: 'room' as const,
        roomId,
      })),
    ],
  })
}

const journals = new WeakMap<DatabaseSync, Map<string, number | undefined>>()
export function trackApproval(sqlite: DatabaseSync, id: string, visible: number | undefined): void {
  const journal = journals.get(sqlite)
  if (journal && !journal.has(id)) journal.set(id, visible)
}
export function touchedApprovalIds(sqlite: DatabaseSync): string[] {
  return [...(journals.get(sqlite)?.keys() ?? [])]
}
export function collectApprovalChanges(
  sqlite: DatabaseSync,
  work: () => void,
): Map<string, number | undefined> {
  if (!sqlite.isTransaction) throw new Error('Approval mutations require a transaction')
  if (journals.has(sqlite)) throw new Error('Nested approval mutations are not supported')
  const journal = new Map<string, number | undefined>()
  journals.set(sqlite, journal)
  try {
    work()
    return journal
  } finally {
    journals.delete(sqlite)
  }
}

// Column names come only from these internal typed schemas, never from an external input.
export function patchApproval(
  sqlite: DatabaseSync,
  id: string,
  values: Partial<ApprovalRow>,
  at: string,
): void {
  if (!sqlite.isTransaction) throw new Error('Approval mutations require a transaction')
  const columns = Object.entries(values).filter(
    ([key]) => !['id', 'version', 'updated_at'].includes(key),
  )
  const entries = columns.map(
    ([key, value]) => [key, Array.isArray(value) ? JSON.stringify(value) : value] as const,
  )
  if (!entries.length) return
  trackApproval(sqlite, id, readApprovalRow(sqlite, id)?.visible)
  sqlite
    .prepare(
      `UPDATE approvals SET ${entries.map(([key]) => `${key} = ?`).join(', ')}, updated_at = ?, version = version + 1 WHERE id = ?`,
    )
    .run(...entries.map(([, value]) => value as SQLInputValue), at, id)
  const row = readApprovalRow(sqlite, id)!
  const derived = deriveApproval(row, readDelivery(sqlite, id)?.state)
  sqlite
    .prepare('UPDATE approvals SET phase = ?, status = ? WHERE id = ?')
    .run(derived.phase, derived.status, id)
}
export function refreshApproval(sqlite: DatabaseSync, id: string, at: string): void {
  const row = readApprovalRow(sqlite, id)!
  patchApproval(sqlite, id, deriveApproval(row, readDelivery(sqlite, id)?.state), at)
}
export function approvalDraft(
  sqlite: DatabaseSync,
  id: string,
  options: ApprovalReadOptions = {},
  requested = false,
): DomainEventDraft[] {
  const row = readApprovalRow(sqlite, id)
  // A hidden stage record folded into its visible card is deleted in the same transaction.
  return row?.visible
    ? [
        {
          type: requested ? 'approval.requested' : 'approval.updated',
          data: approvalView(sqlite, row, options),
        },
      ]
    : []
}
