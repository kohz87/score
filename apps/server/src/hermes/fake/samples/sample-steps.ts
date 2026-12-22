import type { SubagentSummary } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { unifiedDiff } from '../../../domain/line-diff.ts'
import { recordFrame } from '../../../domain/watch-frames.ts'
import { redactBounded } from '../../../redact.ts'

// The tool calls of the rendering samples (RT.U1-11), stored as the rows a real run leaves: the cards are built from them.

export interface SampleStep {
  tool: string
  args: string
  result?: string
  status?: 'ok' | 'error'
  callId?: string
  parentCallId?: string
  subagent?: SubagentSummary
}

const BEFORE = [
  'def page(after):',
  '    rows = db.events.where(created_at__gt=after)',
  '    return rows[:50]',
  '',
].join('\n')
const AFTER = [
  'PAGE_SIZE = 50',
  '',
  '',
  'def page(after):',
  '    # (created_at, id): two events in one millisecond both come through.',
  '    rows = db.events.where(cursor__gt=after)',
  '    return rows[:PAGE_SIZE]',
  '',
].join('\n')
const EDITED = 'samples/feed.py'

export const EDIT_DIFF = unifiedDiff(BEFORE, AFTER)

const LONG_OUTPUT = Array.from(
  { length: 60 },
  (_, index) => `ok ${index + 1} feed keeps event ${index + 1} of the same millisecond (4 ms)`,
).join('\n')

export const EVERY_STEP: readonly SampleStep[] = [
  {
    tool: 'read_file',
    args: 'api/events.py',
    result: 'PAGE_SIZE = 50\n\n\ndef page(after):\n    …',
  },
  { tool: 'terminal', args: 'pnpm test api/events --reporter verbose', result: LONG_OUTPUT },
  {
    tool: 'terminal',
    args: 'pnpm lint',
    result:
      'api/events.ts:14:7  error  "rows" is assigned a value but never used\n\n1 problem (1 error)\nExit code 1',
    status: 'error',
  },
  { tool: 'patch', args: EDITED, result: EDIT_DIFF },
  {
    tool: 'search_files',
    args: 'cursor__gt in api/',
    result: 'api/events.py:6\napi/test_events.py:21',
  },
  {
    tool: 'web_fetch',
    args: 'https://example.com/docs/server-sent-events?section=reconnecting&language=en',
    result: 'Server-sent events: a browser reconnects by itself and sends the last id it saw.',
  },
  {
    tool: 'Task',
    args: 'Look for other places that page by time alone',
    result: 'Two more places page by time alone: the audit log and the export.',
    callId: 'sample-helper',
    subagent: {
      status: 'done',
      description: 'Look for other places that page by time alone',
      subagentType: 'researcher',
      toolCalls: 2,
      durationMs: 41_000,
      totalTokens: 5_200,
    },
  },
  { tool: 'Grep', args: 'created_at__gt', result: '3 files', parentCallId: 'sample-helper' },
  { tool: 'Read', args: 'api/audit.py', result: '118 lines', parentCallId: 'sample-helper' },
]

export function storeSteps(
  sqlite: DatabaseSync,
  runId: string,
  steps: readonly SampleStep[],
  at: string,
): void {
  const insert = sqlite.prepare(
    `INSERT INTO tool_calls
       (run_id, seq, tool, preview, status, started_at, ended_at, result_preview, call_id, parent_call_id, subagent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  steps.forEach((step, index) =>
    insert.run(
      runId,
      index + 1,
      step.tool,
      redactBounded(step.args, 400),
      step.status ?? 'ok',
      at,
      at,
      step.result === undefined ? null : redactBounded(step.result, 500),
      step.callId ?? null,
      step.parentCallId ?? null,
      step.subagent ? JSON.stringify(step.subagent) : null,
    ),
  )
}

/** The edit as Watch records it, so the changed file is in Results and opens with its lines. */
export function storeEdit(sqlite: DatabaseSync, agentId: string, runId: string, at: string): void {
  recordFrame(sqlite, {
    agentId,
    runId,
    at,
    callKey: `${runId}:edit`,
    surface: 'editor',
    payload: { path: EDITED, diff: EDIT_DIFF, language: 'python' },
    caption: `Edited ${EDITED}`,
  })
}
