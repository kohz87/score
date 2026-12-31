import type { DatabaseSync } from 'node:sqlite'
import {
  SubagentSummarySchema,
  WEB_SOURCES_MAX,
  WebSourceSchema,
  type MessagePart,
  type SubagentSummary,
  type WebSource,
} from '@score/contract'
import { z } from 'zod'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { redact, redactBounded } from '../redact.ts'
import { MessageRunSchema, type MessageRun } from './message-runs-turns.ts'
import { EVERY, olderParts, stepsOf, type StepRange } from './reply-parts.ts'
import { messageFromRow, storeMessage } from './rooms.ts'
import { RESULT_PREVIEW_BYTES } from './step-results.ts'
import { mediaIdOf } from './watch-store.ts'

// Surfaces an approval of a Score-run, or of a Score agent's tool, in the room that started the run. Messages are append-only, so the
// card is its own agent message; the fixed id makes this idempotent per approval.
export function approvalMessage(
  sqlite: DatabaseSync,
  approvalId: string,
  now: string,
): DomainEventDraft[] {
  const value = sqlite
    .prepare(
      `SELECT m.room_id, m.agent_id, m.job_id, a.run_id FROM approvals a
       LEFT JOIN message_runs m ON m.run_id = a.run_id WHERE a.id = ? AND a.origin IN ('score-run', 'score-agent')`,
    )
    .get(approvalId)
  if (!value) return []
  const row = z
    .object({
      room_id: z.string().nullable(),
      agent_id: z.string().nullable(),
      job_id: z.string().nullable(),
      run_id: z.string().nullable(),
    })
    .parse(value)
  if (!row.room_id || !row.agent_id) return []
  return storeMessage(
    sqlite,
    {
      id: `approval:${approvalId}`,
      roomId: row.room_id,
      author: { kind: 'agent', agentId: row.agent_id },
      to: [],
      parts: [{ kind: 'approval', approvalId }],
      refs: row.run_id ? [{ kind: 'run', runId: row.run_id }] : [],
      streaming: false,
      createdAt: now,
      ...(row.job_id ? { jobId: row.job_id } : {}),
    },
    now,
  )
}

export function toolsSummary(tools: string[]): string | null {
  if (!tools.length) return null
  const commands = tools.filter((tool) => tool === 'terminal').length
  const files = tools.filter((tool) => ['write_file', 'patch', 'edit_file'].includes(tool)).length
  const other = tools.length - commands - files
  const parts = []
  if (commands) parts.push(`Ran ${commands} command${commands === 1 ? '' : 's'}`)
  if (files) parts.push(`${commands ? 'edited' : 'Edited'} ${files} file${files === 1 ? '' : 's'}`)
  if (other) parts.push(`${parts.length ? 'used' : 'Used'} ${other} tool${other === 1 ? '' : 's'}`)
  return parts.join(' and ')
}

const MAX_TOOL_CARDS = 30
const MAX_THINKING_PARTS = 8
const ActivityRowSchema = z.object({
  seq: z.int(),
  tool: z.string().min(1).nullable(),
  text: z.string().nullable(),
  preview: z.string().nullable(),
  status: z.enum(['running', 'ok', 'error']).nullable(),
  result_preview: z.string().nullable(),
  call_id: z.string().nullable(),
  parent_call_id: z.string().nullable(),
  subagent: z.string().nullable(),
  more: z.int(),
  image: z.string().nullable(),
  sources: z.string().nullable(),
  in_box: z.int(),
})

/** The stored sub-agent summary; anything unreadable is absent (PLAN 8.7). */
function readSubagent(stored: string | null): SubagentSummary | undefined {
  if (stored === null) return undefined
  try {
    const parsed = SubagentSummarySchema.safeParse(JSON.parse(stored))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

/** The pages of a web search as links. One whose address holds something secret is left out: cut, it would lead elsewhere. */
function readSources(stored: string | null): WebSource[] {
  if (stored === null) return []
  const list = z.array(z.unknown()).safeParse(JSON.parse(stored)).data ?? []
  return list
    .flatMap((value) => WebSourceSchema.safeParse(value).data ?? [])
    .filter(({ url }) => redact(url) === url)
    .map((source) => ({ ...source, title: redact(source.title).slice(0, 200) }))
    .slice(0, WEB_SOURCES_MAX)
}

/**
 * The tool calls and reasoning of a run as message parts (PLAN 5.25), in the order Hermes sent them. Stored previews were
 * redacted when they arrived; they are redacted and bounded again here because the parts become the stored message.
 */
export function activityParts(
  sqlite: DatabaseSync,
  runId: string,
  /** Those of one part of a reply (reply-parts.ts). */
  { after, until }: StepRange = EVERY,
): { parts: MessagePart[]; overflow: boolean } {
  const rows = z.array(ActivityRowSchema).parse(
    sqlite
      .prepare(
        `SELECT seq, tool, NULL AS text, preview, status, result_preview, call_id, parent_call_id, subagent,
           EXISTS (SELECT 1 FROM tool_results r WHERE r.run_id = c.run_id AND r.seq = c.seq) AS more,
           -- The picture of a Score agent's step in a browser stands in its replay (runtimes/score/tool-views.ts).
           CASE WHEN tool = 'browser' THEN (SELECT json_extract(w.payload, '$.imageUrl') FROM watch_frames w
             WHERE w.run_id = c.run_id AND w.call_key = c.run_id || ':' || c.call_id) END AS image,
           sources,
           -- Decision 266: every command of such a turn, but those that asked to leave.
           tool IN ('Bash', 'Monitor') AND EXISTS (SELECT 1 FROM coding_box_runs b WHERE b.run_id = c.run_id)
             AND NOT EXISTS (SELECT 1 FROM coding_box_left l WHERE l.run_id = c.run_id AND l.tool_use_id = c.call_id) AS in_box
         FROM tool_calls c WHERE run_id = ?1 AND seq > ?2 AND seq <= ?3
         UNION ALL SELECT seq, NULL, text, NULL, NULL, NULL, NULL, NULL, NULL, 0, NULL, NULL, 0 FROM run_thinking WHERE run_id = ?1 AND seq > ?2 AND seq <= ?3 ORDER BY seq`,
      )
      .all(runId, after, until),
  )
  const parts: MessagePart[] = []
  let tools = 0
  let thoughts = 0
  let overflow = false
  for (const row of rows) {
    if (row.tool && row.status) {
      if (tools >= MAX_TOOL_CARDS) {
        overflow = true
        continue
      }
      tools++
      const image = mediaIdOf(row.image)
      const sources = readSources(row.sources)
      parts.push({
        kind: 'tool',
        tool: row.tool.slice(0, 200),
        args: redactBounded(row.preview ?? '', 400),
        result:
          row.result_preview === null
            ? null
            : redactBounded(row.result_preview, RESULT_PREVIEW_BYTES),
        status: row.status,
        ...(row.call_id ? { callId: row.call_id.slice(0, 200) } : {}),
        ...(row.parent_call_id ? { parentCallId: row.parent_call_id.slice(0, 200) } : {}),
        ...(readSubagent(row.subagent) ? { subagent: readSubagent(row.subagent)! } : {}),
        ...(row.in_box ? { inBox: true as const } : {}),
        ...(row.more ? { more: row.seq } : {}),
        ...(image ? { image } : {}),
        ...(sources.length ? { sources } : {}),
      })
    } else if (row.text && thoughts < MAX_THINKING_PARTS) {
      thoughts++
      parts.push({ kind: 'thinking', text: redactBounded(row.text, 4096) })
    }
  }
  return { parts, overflow }
}

/**
 * The tool cards and reasoning of a reply that is still being written (PLAN 5.39), as the `message.updated` the browser
 * replaces the message's parts with. They are what completion stores in front of the text, so the card that appears here
 * stays where it is when the reply ends. Nothing is stored now: the final parts are written by `completeRunMessage`.
 */
export function liveActivityDraft(sqlite: DatabaseSync, runId: string): DomainEventDraft[] {
  const value = sqlite.prepare('SELECT * FROM message_runs WHERE run_id = ?').get(runId)
  if (!value) return []
  const mapping = MessageRunSchema.parse(value)
  if (mapping.state !== 'active' || mapping.purpose === 'summary') return []
  const message = messageFromRow(
    sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(mapping.message_id),
  )
  if (!message.streaming) return []
  const drafts = endedAbove(sqlite, mapping)
  const { parts } = activityParts(sqlite, runId, stepsOf(sqlite, message.id))
  if (parts.length === 0) return drafts
  return [
    ...drafts,
    {
      type: 'message.updated',
      data: {
        roomId: mapping.room_id,
        messageId: message.id,
        parts: [...parts, ...message.parts.filter((part) => part.kind === 'text')],
      },
    },
  ]
}

/** A program's step without a report counts as done, once its turn is over. */
function over(part: MessagePart): MessagePart {
  if (part.kind !== 'tool' || !isUnderWay(part)) return part
  const { subagent } = part
  return {
    ...part,
    ...(part.status === 'running' ? { status: 'ok' } : {}),
    ...(subagent?.status === 'running' ? { subagent: { ...subagent, status: 'done' } } : {}),
  }
}
/** The call of an agent in the background ends at once, and the agent itself goes on. */
const isUnderWay = (part: MessagePart): boolean =>
  part.kind === 'tool' && (part.status === 'running' || part.subagent?.status === 'running')

/** A step that began in an older part of the reply ends there, however much stands below it by then. `isOver`: the turn has ended. */
export function endedAbove(
  sqlite: DatabaseSync,
  { room_id: roomId, message_id, run_id: runId }: MessageRun,
  { isOver = false }: { isOver?: boolean } = {},
): DomainEventDraft[] {
  if (runId === null) return []
  return olderParts(sqlite, message_id).flatMap(({ id, parts }): DomainEventDraft[] => {
    // How much an agent did is told after its end, so one that has ended is looked at too.
    if (!parts.some((part) => isUnderWay(part) || (part.kind === 'tool' && part.subagent)))
      return []
    const now = [
      ...activityParts(sqlite, runId, stepsOf(sqlite, id)).parts.map((part) =>
        isOver ? over(part) : part,
      ),
      ...parts.filter((part) => part.kind !== 'tool' && part.kind !== 'thinking'),
    ]
    if (JSON.stringify(now) === JSON.stringify(parts)) return []
    sqlite.prepare('UPDATE messages SET parts = ? WHERE id = ?').run(JSON.stringify(now), id)
    return [{ type: 'message.updated', data: { roomId, messageId: id, parts: now } }]
  })
}
