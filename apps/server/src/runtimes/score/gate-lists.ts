import {
  CallArgumentSchema,
  NEXT_ONES_MAX,
  ServerAnswerSchema,
  type CallArgument,
  type NamedThing,
  type ServerAnswer,
  type ServerField,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { insertScoreApproval, type ScoreApproval } from '../../domain/approval-writes.ts'
import { json, NamesRow } from '../../domain/approval-list-view.ts'
import { saysReadOnly } from '../../domain/mcp-servers/tools.ts'
import type { Wanted } from './gate-ledger.ts'
import { mayCoverNext, shapeOf } from './actions/next-ones.ts'
import { keepable, openPlaces, valuesOf } from './tools/answered-question.ts'
import type { ServerQuestion } from './tools/server-question.ts'
import type { CheckedCall } from './tools/types.ts'

// The rows of a card with a list (RT.R3-31): what was asked, what the person ticked, and each yes that went to a server. The
// rules that must hold whatever this code does are triggers there (0158).

type McpCall = Extract<CheckedCall, { tool: 'mcp' }>
/** One call as its card shows it. */
export interface Listing {
  names: readonly NamedThing[]
  args: readonly CallArgument[]
  /** The call, whole. */
  shown: string
}
export interface ListedWanted extends Wanted {
  checked: McpCall
  digest: string
  listing: Listing
}

/** Puts the card there with its calls, for the caller's `mutate`. */
export function insertList(
  sqlite: DatabaseSync,
  ask: ScoreApproval,
  list: {
    server: { id: string; label: string }
    calls: readonly ListedWanted[]
    /** What the server asks, for each call; without it Score asks. */
    asked?: readonly ServerQuestion[]
    offersNext: boolean
  },
): void {
  const { server, calls, asked } = list
  const { name, toolDigest, args } = calls[0]!.checked
  insertScoreApproval(sqlite, ask)
  const next = list.offersNext && !asked
  sqlite
    .prepare(
      `INSERT INTO approval_lists (approval_id, run_id, asks, server_id, server_label, tool_name, tool_digest, form, open_places, next_shape, next_max)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...([ask.id, ask.runId, asked ? 'server' : 'score', server.id, server.label] as const),
      ...([name, toolDigest, asked ? JSON.stringify(asked[0]!.fields) : null] as const),
      asked ? placesOffered(sqlite, calls, asked) : null,
      ...([next ? shapeOf(args) : null, next ? NEXT_ONES_MAX : null] as const),
    )
  const insert = sqlite.prepare(
    `INSERT INTO approval_list_calls (approval_id, n, request_id, digest, names, args, shown, said, listed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  )
  calls.forEach(({ requestId, digest, listing }, at) => {
    const said = asked?.[at]
    insert.run(
      ...([ask.id, at + 1, requestId, digest] as const),
      ...([JSON.stringify(listing.names), JSON.stringify(listing.args)] as const),
      ...([listing.shown, said ? saidOf(said) : null] as const),
    )
  })
}
/** What stays open when the person answers this for good; null: they aren't asked that. Without Score's own card no press could. */
function placesOffered(
  sqlite: DatabaseSync,
  calls: readonly ListedWanted[],
  asked: readonly ServerQuestion[],
): string | null {
  if (!calls.some(({ requestId }) => pressFor(sqlite, requestId))) return null
  const kept = calls
    .map(({ listing }, at) => keepable(asked[at]!, valuesOf(listing)))
    .filter((pattern) => pattern !== null)
  return kept.length > 0 ? JSON.stringify(openPlaces(kept)) : null
}
const saidOf = ({ words, cut }: ServerQuestion) =>
  cut ? `${words}\n[The rest was too long to show.]` : words

const CallRow = z.object({ digest: z.string(), ticked: z.int().nullable(), count: z.int() })
/** The call on this card; undefined: the card has no list, or it isn't on it. */
export function listedCall(sqlite: DatabaseSync, approvalId: string, requestId: string) {
  const row = sqlite
    .prepare(
      `SELECT digest, ticked, (SELECT count(*) FROM approval_list_calls WHERE approval_id = ?1 AND listed = 1) AS count
       FROM approval_list_calls WHERE approval_id = ?1 AND request_id = ?2 AND listed = 1`,
    )
    .get(approvalId, requestId)
  return row === undefined ? undefined : CallRow.parse(row)
}

/** Whether the person already said yes to this very tool in this run. */
export const saidYesBefore = (sqlite: DatabaseSync, { runId, checked }: ListedWanted): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM approval_lists l JOIN approvals a ON a.id = l.approval_id
       WHERE l.run_id = ? AND l.asks = 'score' AND l.server_id = ? AND l.tool_name = ? AND l.tool_digest = ?
         AND a.decision_by = 'you' AND a.decision_choice IN ('once', 'session') LIMIT 1`,
    )
    .get(runId, checked.serverId, checked.name, checked.toolDigest) !== undefined

const NextRow = z.object({ id: z.string(), shape: z.string() })
/** The card whose "next ones" cover this call; null: none does. */
export function coversNext(sqlite: DatabaseSync, { runId, checked }: Wanted): string | null {
  // Asked anew for each: its arguments may say something that the name of the tool doesn't.
  if (checked.tool !== 'mcp' || !mayCoverNext(checked, saysReadOnly(sqlite, checked))) return null
  const rows = sqlite
    .prepare(
      `SELECT l.approval_id AS id, l.next_shape AS shape FROM approval_lists l JOIN approvals a ON a.id = l.approval_id
       WHERE l.run_id = ? AND l.server_id = ? AND l.tool_name = ? AND l.tool_digest = ? AND l.next_left > 0
         AND a.status = 'approved' AND a.decision_by = 'you' AND a.decision_choice = 'once'`,
    )
    .all(runId, checked.serverId, checked.name, checked.toolDigest)
  const shape = shapeOf(checked.args)
  return (
    z
      .array(NextRow)
      .parse(rows)
      .find((row) => row.shape === shape)?.id ?? null
  )
}

/** Another shape ends what was allowed for the ones before it. */
export function endOtherShapes(sqlite: DatabaseSync, { runId, checked }: ListedWanted): void {
  sqlite
    .prepare(
      `UPDATE approval_lists SET next_left = 0
       WHERE run_id = ? AND server_id = ? AND tool_name = ? AND next_left > 0 AND (tool_digest <> ? OR next_shape <> ?)`,
    )
    .run(runId, checked.serverId, checked.name, checked.toolDigest, shapeOf(checked.args))
}

/** One of "the next ones", for the write that starts it: it takes one off, and stands on the card as one nobody saw there. */
export function useNext(sqlite: DatabaseSync, approvalId: string, call: ListedWanted): void {
  sqlite
    .prepare('UPDATE approval_lists SET next_left = next_left - 1 WHERE approval_id = ?')
    .run(approvalId)
  const { names, args, shown } = call.listing
  sqlite
    .prepare(
      `INSERT INTO approval_list_calls (approval_id, n, request_id, digest, names, args, shown, listed, state)
       VALUES (?1, (SELECT max(n) + 1 FROM approval_list_calls WHERE approval_id = ?1), ?2, ?3, ?4, ?5, ?6, 0, 'running')`,
    )
    .run(
      ...([approvalId, call.requestId, call.digest] as const),
      ...([JSON.stringify(names), JSON.stringify(args), shown] as const),
    )
}

type CallState = 'running' | 'done' | 'refused' | 'failed' | 'unknown' | 'left_out'
/** What came of a call, on every card it stands on; those cards. One that is over stays as it is. */
export function noteCall(
  sqlite: DatabaseSync,
  requestId: string,
  state: CallState,
  note: string | null = null,
): string[] {
  return z
    .array(z.object({ approval_id: z.string() }))
    .parse(
      sqlite
        .prepare(
          `UPDATE approval_list_calls SET state = ?, note = ?
           WHERE request_id = ? AND state IN ('waiting', 'running') RETURNING approval_id`,
        )
        .all(state, note, requestId),
    )
    .map((row) => row.approval_id)
}

/** The server's words, on the card that asked before they were known. */
export function noteSaid(sqlite: DatabaseSync, requestId: string, said: ServerQuestion): string[] {
  return z
    .array(z.object({ approval_id: z.string() }))
    .parse(
      sqlite
        .prepare(
          `UPDATE approval_list_calls SET said = ? WHERE request_id = ? AND said IS NULL RETURNING approval_id`,
        )
        .all(saidOf(said), requestId),
    )
    .map((row) => row.approval_id)
}

/** After a call that didn't work nothing goes on by itself. */
export function endNextAfter(sqlite: DatabaseSync, requestId: string): void {
  sqlite
    .prepare(
      `UPDATE approval_lists SET next_left = 0 WHERE next_left > 0 AND approval_id IN
         (SELECT approval_id FROM approval_list_calls WHERE request_id = ?)`,
    )
    .run(requestId)
}

/**
 * The card of Score on which the person ticked this call and said yes, with the names that stood on it then; null: there is
 * none. What the run learned about the call after that was on no card.
 */
export function pressFor(
  sqlite: DatabaseSync,
  requestId: string,
): { approvalId: string; names: readonly NamedThing[]; args: readonly CallArgument[] } | null {
  const row = sqlite
    .prepare(
      `SELECT a.id AS approvalId, c.names, c.args FROM approval_list_calls c JOIN approval_lists l ON l.approval_id = c.approval_id
         JOIN approvals a ON a.id = c.approval_id
       WHERE c.request_id = ? AND c.listed = 1 AND c.ticked = 1 AND l.asks = 'score'
         AND a.status = 'approved' AND a.decision_by = 'you'`,
    )
    .get(requestId)
  return row === undefined ? null : PressRow.parse(row)
}
const PressRow = z.object({
  ...{ approvalId: z.string(), names: NamesRow, args: json(z.array(CallArgumentSchema)) },
})

/** Whether a card with the server's words about this call was there, or a yes went out: then a press on Score's card says no more. */
export const wasAskedByServer = (sqlite: DatabaseSync, requestId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM server_confirms WHERE request_id = ?1 UNION ALL
       SELECT 1 FROM approval_list_calls c JOIN approval_lists l ON l.approval_id = c.approval_id
       WHERE c.request_id = ?1 AND l.asks = 'server'`,
    )
    .get(requestId) !== undefined

/** On disk before the yes goes out. The database refuses one that nobody gave. */
export function recordConfirm(
  sqlite: DatabaseSync,
  {
    requestId,
    approvalId,
    questionId = null,
  }: { requestId: string; approvalId: string; questionId?: string | null },
  at: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO server_confirms (request_id, round, approval_id, question_id, at)
       VALUES (?1, (SELECT count(*) + 1 FROM server_confirms WHERE request_id = ?1), ?2, ?3, ?4)`,
    )
    .run(requestId, approvalId, questionId, at)
}

/** What the person answered to a server's question, and whether that counts from now on; null: nothing. */
export function answerOf(
  sqlite: DatabaseSync,
  approvalId: string,
): { content: ServerAnswer; remember: boolean } | null {
  const row = sqlite
    .prepare('SELECT answer, remember FROM approval_lists WHERE approval_id = ?')
    .get(approvalId) as { answer: string | null; remember: number } | undefined
  if (row?.answer == null) return null
  const content = ServerAnswerSchema.parse(JSON.parse(row.answer))
  return { content, remember: row.remember === 1 }
}

export const sameFields = (a: readonly ServerField[], b: readonly ServerField[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b)
