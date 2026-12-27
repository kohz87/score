import {
  OrchestrationSummarySchema,
  WorkflowRunSummarySchema,
  type NeedsYou,
  type OrchestrationSummary,
  type WorkflowRunSummary,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { rowOf } from '../../db/row-by-row.ts'
import { isTerminalStatus } from './store.ts'
import { isUnreadable, stuckIn, UNREADABLE, type RunHead } from './unreadable-runs.ts'

// What the lists and the events say of a run that can't be read: its name, where it stands, how far it came and what the
// person can do about it. Built from single columns, whose types and words the tables hold.

const time = (value: unknown): string | null => {
  const at = new Date(typeof value === 'string' ? value : NaN)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

/** A number as the contract has it, whatever is stored. */
const atLeast = (least: number, value: unknown): number =>
  Number.isSafeInteger(value) ? Math.max(least, value as number) : least

/** How many of the run's rows are in one of the states. */
function counts(sqlite: DatabaseSync, id: string, table: 'wf_nodes' | 'orc_steps') {
  const column = table === 'wf_nodes' ? 'state' : 'status'
  const found = sqlite
    .prepare(
      `SELECT ${column} AS state, COUNT(*) AS n FROM ${table} WHERE orchestration_id = ? GROUP BY 1`,
    )
    .all(id) as { state: string; n: number }[]
  return (...states: string[]) =>
    found.reduce((sum, { state, n }) => sum + (!states[0] || states.includes(state) ? n : 0), 0)
}

function common(sqlite: DatabaseSync, head: RunHead) {
  const { id, status } = head
  const row = rowOf(
    sqlite.prepare(
      `SELECT title, lead_agent_id, room_id, brief_id, gate_policy, lead_turns_used, created_at, updated_at, ended_at
       FROM orchestrations WHERE id = ?`,
    ),
    id,
  )!
  const open = sqlite
    .prepare(
      `SELECT id, state = 'unknown' AS unknown FROM orc_attempts WHERE orchestration_id = ? AND abandoned_at IS NULL
         AND (state = 'unknown' OR (stop_requested_at IS NOT NULL AND stop_acknowledged_at IS NULL AND state IN ('send_started', 'running')))`,
    )
    .all(id) as { id: string; unknown: 0 | 1 }[]
  // Of a run that isn't paused for it: what the person can still answer for.
  const stuck = stuckIn(sqlite, id)
  const needsYou: NeedsYou[] = isUnreadable(head)
    ? [{ kind: 'paused', reason: UNREADABLE }]
    : [
        ...open.flatMap((one) =>
          one.unknown ? [{ kind: 'unknown' as const, attemptId: one.id }] : [],
        ),
        ...stuck.needs,
      ]
  return {
    row,
    shown: {
      ...{ id, title: row['title'], status, revision: atLeast(1, head.revision), ...stuck.shown },
      pauseReason: status === 'paused' ? head.pause_reason : null,
      ...{ roomId: row['room_id'], briefId: row['brief_id'] },
      ownership: !isTerminalStatus(status) ? 'owned' : open.length > 0 ? 'draining' : 'released',
      createdAt: time(row['created_at']) ?? new Date(0).toISOString(),
      updatedAt: time(row['updated_at']) ?? new Date(0).toISOString(),
      endedAt: isTerminalStatus(status) ? time(row['ended_at']) : null,
    },
    needsYou,
  }
}

export function plainWorkflowSummary(sqlite: DatabaseSync, head: RunHead): WorkflowRunSummary {
  const { shown, needsYou } = common(sqlite, head)
  const of = counts(sqlite, head.id, 'wf_nodes')
  const wf = rowOf(
    sqlite.prepare(
      `SELECT workflow_id AS workflowId, workflow_name AS workflowName, version, gate_policy AS gatePolicy,
         graph_outcome AS graphOutcome, rerun_of AS rerunOf, (SELECT COUNT(*) FROM orc_attempts a
           WHERE a.orchestration_id = w.orchestration_id AND state IN ('unknown', 'abandoned') AND evidence IS NULL) AS unconfirmed
       FROM wf_runs w WHERE orchestration_id = ?`,
    ),
    head.id,
  )
  return WorkflowRunSummarySchema.parse({
    ...shown,
    ...wf,
    version: atLeast(1, wf?.['version']),
    outcomeNote: null,
    nodes: {
      ...{ total: of(), waiting: of('waiting'), ready: of('ready'), running: of('running') },
      ...{ gateOpen: of('gate_open'), succeeded: of('succeeded'), failed: of('failed') },
      ...{ skipped: of('skipped'), unresolved: of('unresolved') },
    },
    needsYou: needsYou.map((item) => (item.kind === 'unknown' ? { ...item, nodeId: null } : item)),
  })
}

export function plainLeadSummary(sqlite: DatabaseSync, head: RunHead): OrchestrationSummary {
  const { row, shown, needsYou } = common(sqlite, head)
  const of = counts(sqlite, head.id, 'orc_steps')
  return OrchestrationSummarySchema.parse({
    ...{ ...shown, needsYou, leadAgentId: row['lead_agent_id'], gatePolicy: row['gate_policy'] },
    steps: {
      ...{ total: of(), active: of('pending_gate', 'queued', 'admitted', 'unknown') },
      ...{ succeeded: of('succeeded'), failed: of('failed', 'blocked', 'rejected') },
    },
    ...{ leadTurnsUsed: atLeast(0, row['lead_turns_used']), maxLeadTurns: null },
  })
}
