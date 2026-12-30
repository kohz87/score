import type { DatabaseSync } from 'node:sqlite'
import { markCall } from '../../domain/connector-sign-in/outside-files.ts'
import { noteWeb, outsideReached } from '../../domain/connector-sign-in/strangers.ts'
import { rulesFor } from '../../domain/main-agent/rules.ts'
import { mcpLevel, saysReadOnly } from '../../domain/mcp-servers/tools.ts'
import { RULE_NEVER, SETTINGS_CHANGED } from '../../domain/approval-runs.ts'
import { readApprovalRow, readDelivery } from '../../domain/approval-store.ts'
import { bringsWords, sortCall } from './actions/kinds.ts'
import { whileLooking } from './looking/only-reads.ts'
import { withRules } from './actions/rules.ts'
import {
  readFacts,
  type BrowserSource,
  type Facts,
  type OwnRight,
  type SearchSource,
} from './gate-facts.ts'
import { coversNext, listedCall, useNext, type ListedWanted } from './gate-lists.ts'
import { callDigest, canonicalJson, placeOfCall, sha256 } from './tools/digest.ts'
import { decide, type GateDecision } from './tools/gate-rules.ts'
import { modelName } from './tools/names.ts'
import type { AskedCall, CheckedCall, Place } from './tools/types.ts'
import { RULES_CALL } from './tools/workspace-rules.ts'

// What the database says about one call, always read at that moment, and the one write that lets a tool start.

/** The call that would run, and for whom. */
export interface Wanted extends Pick<AskedCall, 'requestId' | 'runId' | 'step' | 'call'> {
  agentId: string
  sessionId: string
  jobId: string
  helperId?: string | undefined
  checked: CheckedCall
  place: Place
}
export interface Sources {
  /** Where the agent works now, by its settings; null when it has no such place any more. */
  placeOf(sqlite: DatabaseSync, agentId: string): Place | null
  ownRight: OwnRight
  /** Left out: nobody has a browser. */
  browser?: BrowserSource | undefined
  /** Left out: nobody can search the web. */
  search?: SearchSource | undefined
}
/** `left_out`: the person allowed the list without this one. `other_tool`: they allowed it, and its server lists another one now. */
export type Seen =
  | 'go'
  | 'pending'
  | 'refused'
  | 'left_out'
  | 'expired'
  | 'changed'
  | 'other_tool'
  | 'never'
  | 'stopped'

/** Takes the run, the agent, the session and the job. */
const OPEN_RUN = `FROM runs r JOIN score_sessions s ON s.agent_id = r.profile AND s.session_id = r.session_id
  WHERE r.id = ? AND r.profile = ? AND r.session_id = ? AND s.job_id = ?
    AND r.runtime = 'score' AND r.status IN ('queued', 'running', 'waiting_for_approval')`
const MOVED = "Where this agent works was changed, so this call didn't run."

/** Whether the run is open, and the agent's own, in the session and the job it was named with. */
export const isOpen = (
  sqlite: DatabaseSync,
  run: Pick<Wanted, 'runId' | 'agentId' | 'sessionId' | 'jobId'>,
): boolean =>
  sqlite.prepare(`SELECT 1 ${OPEN_RUN}`).get(run.runId, run.agentId, run.sessionId, run.jobId) !==
  undefined

/** The table's answer with the settings of now. `digest` is of the call where it would run now. */
export function judge(
  sqlite: DatabaseSync,
  wanted: Wanted,
  sources: Sources,
): {
  digest: string | null
  decision: GateDecision
  approvalOf: Facts['approvalOf']
  shown: Facts['shown'] | null
  settings: string
} {
  const { checked, place } = wanted
  const now = sources.placeOf(sqlite, wanted.agentId)
  const digest = now && callDigest(checked, placeOfCall(checked, now))
  if (!now || digest !== callDigest(checked, place))
    return {
      digest,
      decision: { do: 'error', text: MOVED },
      approvalOf: new Map(),
      shown: null,
      settings: '',
    }
  const desk = { home: now, source: sources.browser }
  const facts = readFacts(sqlite, checked, wanted, sources.ownRight, desk, sources.search)
  const { approvalOf, shown, mode, never, goAhead, mcp } = facts
  const screen = (facts.browser ?? facts.desktop)?.unavailable ?? null
  // What the person said the main agent may do by itself. The workspace's rules belong to its prompt, not to what it does.
  const rules = checked === RULES_CALL ? null : rulesFor(sqlite, wanted.agentId)
  const settings = JSON.stringify([mode, never, [...goAhead], mcp, screen, facts.search, rules])
  const table = decide(checked, place, facts)
  const sorted = () =>
    sortCall(checked, place, {
      saysReadOnly: checked.tool === 'mcp' ? saysReadOnly(sqlite, checked) : null,
      outside: outsideReached(sqlite, { jobId: wanted.jobId }),
    })
  const ruled = rules ? withRules(table, checked, place, facts, { rules, ...sorted() }) : table
  // Last, so that nothing before it can let a turn that nobody watches do more than read.
  const kinds = () => (checked === RULES_CALL ? [] : sorted().kinds)
  const decision = whileLooking(sqlite, wanted.runId, ruled, checked, kinds) ?? ruled
  return { digest, decision, approvalOf, shown, settings }
}

/** Whether the person's answer lets this call run. Everything counts as "no" but the one row that says yes. */
export function look(
  sqlite: DatabaseSync,
  approvalId: string,
  wanted: Wanted,
  sources: Sources,
): Seen {
  if (!isOpen(sqlite, wanted)) return 'stopped'
  const row = readApprovalRow(sqlite, approvalId)
  if (!row) return 'refused'
  if (row.status === 'pending') return 'pending'
  if (row.status === 'expired') return 'expired'
  if (row.closed_reason === SETTINGS_CHANGED) return 'changed'
  if (row.closed_reason === RULE_NEVER) return 'never'
  const { checked } = wanted
  const { digest, decision } = judge(sqlite, wanted, sources)
  if (row.status === 'approved' && decision.do === 'block' && decision.rule) return 'never'
  const listed = listedCall(sqlite, approvalId, wanted.requestId)
  if (listed?.ticked === 0 && row.status === 'approved') return 'left_out'
  if (
    row.status === 'approved' &&
    checked.tool === 'mcp' &&
    mcpLevel(sqlite, wanted.agentId, checked) === 'unknown'
  )
    return 'other_tool'
  // On a card with a list each call stands for itself; without one the row is the call.
  const isThis = listed
    ? listed.ticked === 1 && listed.digest === digest
    : row.request_id === wanted.requestId && row.command_digest === digest
  return isThis &&
    row.status === 'approved' &&
    row.origin === 'score-agent' &&
    row.profile === wanted.agentId &&
    row.run_id === wanted.runId &&
    (row.decision_choice === 'once' || row.decision_choice === 'session') &&
    row.decision_by === 'you' &&
    row.closed_reason === null &&
    readDelivery(sqlite, approvalId)?.state === 'applied' &&
    decision.do !== 'block' &&
    decision.do !== 'error'
    ? 'go'
    : 'refused'
}

/** Why a yes to this card would start nothing any more; null: it would, or what is in the way isn't a setting. */
export function forbiddenNow(
  sqlite: DatabaseSync,
  wanted: Wanted,
  sources: Sources,
): typeof RULE_NEVER | typeof SETTINGS_CHANGED | null {
  const { decision } = judge(sqlite, wanted, sources)
  if (decision.do !== 'block') return null
  return decision.rule ? RULE_NEVER : SETTINGS_CHANGED
}

/** The card a call waited for, and the key that "for this session" is kept under, as it was asked. */
export interface Card {
  approvalId: string
  grantKey: string
  /** What the person had set when the card was made. */
  settings: string
}
/** One of "the next ones like it" of an earlier card. */
export interface Next {
  nextOf: string
  call: ListedWanted
}
export type Start =
  { ok: true; digest: string } | { ok: false; seen: Exclude<Seen, 'go'>; text?: string }

/**
 * The start of a tool, for the caller's `durableTx`: every check again, and the row, in one write. The database refuses a
 * second start of a request and a second tool for one "once" (0119).
 */
export function startTool(
  sqlite: DatabaseSync,
  wanted: Wanted,
  card: Card | Next | null,
  sources: Sources,
  at: string,
): Start {
  let by: string
  let approvalId: string | null
  if (card && 'nextOf' in card) {
    const { decision } = judge(sqlite, wanted, sources)
    const stays = decision.do === 'ask' && !wasAsked(sqlite, wanted)
    if (!stays || coversNext(sqlite, wanted) !== card.nextOf) return { ok: false, seen: 'pending' }
    useNext(sqlite, card.nextOf, card.call)
    by = 'grant'
    approvalId = card.nextOf
  } else if (card) {
    const seen = look(sqlite, card.approvalId, wanted, sources)
    if (seen !== 'go') return { ok: false, seen }
    // One "once" starts one tool, says 0119. Several of a list are told apart by their rows (0158).
    by =
      (listedCall(sqlite, card.approvalId, wanted.requestId)?.count ?? 1) > 1 ? 'grant' : 'approval'
    approvalId = card.approvalId
  } else {
    const { decision, approvalOf } = judge(sqlite, wanted, sources)
    if (decision.do === 'block' || decision.do === 'error')
      return { ok: false, seen: 'refused', text: decision.text }
    // A call that asked a person once never starts another way.
    if (decision.do !== 'run' || wasAsked(sqlite, wanted)) return { ok: false, seen: 'pending' }
    by = decision.by
    approvalId = (decision.grantKey && approvalOf.get(decision.grantKey)) || null
  }
  const { runId, agentId, sessionId, jobId } = wanted
  const open = sqlite
    .prepare(`UPDATE runs SET updated_at = ? WHERE id = (SELECT r.id ${OPEN_RUN})`)
    .run(at, runId, agentId, sessionId, jobId)
  if (Number(open.changes) !== 1) return { ok: false, seen: 'stopped' }
  const digest = callDigest(wanted.checked, wanted.place)
  sqlite
    .prepare(
      `INSERT INTO score_tool_runs (request_id, run_id, step, call, tool, digest, allowed_by, approval_id, state, started_at,
                                    model_name, own_name, args_digest)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'started', ?, ?, ?, ?)`,
    )
    .run(
      wanted.requestId,
      wanted.runId,
      wanted.step,
      wanted.call,
      wanted.checked.tool,
      digest,
      by,
      approvalId,
      at,
      ...calledAs(wanted.checked),
    )
  sqlite
    .prepare(
      "UPDATE approval_list_calls SET state = 'running' WHERE request_id = ? AND state = 'waiting'",
    )
    .run(wanted.requestId)
  // Marked before the command runs, so no word it brings can arrive without the mark.
  if (wanted.checked.tool === 'shell' && bringsWords(wanted.checked.command, wanted.place))
    noteWeb(sqlite, { jobId })
  markCall(sqlite, jobId, wanted.checked, wanted.place, mayWrite(wanted))
  // A change while the card waited ended the grants there were; this one would come to life after it.
  if (
    card &&
    'grantKey' in card &&
    readApprovalRow(sqlite, card.approvalId)!.decision_choice === 'session' &&
    judge(sqlite, wanted, sources).settings === card.settings
  )
    sqlite
      .prepare(
        `INSERT INTO score_grants (approval_id, agent_id, session_id, grant_key, created_at) SELECT ?1, ?2, ?3, ?4, ?5
         -- Each call of a list comes here. A grant that was ended meanwhile stays ended.
         WHERE NOT EXISTS (SELECT 1 FROM score_grants WHERE approval_id = ?1)
         ON CONFLICT (agent_id, session_id, grant_key) WHERE ended_at IS NULL DO NOTHING`,
      )
      .run(card.approvalId, wanted.agentId, wanted.sessionId, card.grantKey, at)
  return { ok: true, digest }
}

/** Whether a command may leave something in its folder: one that only reads doesn't. */
const mayWrite = ({ checked, place }: Wanted): boolean =>
  checked.tool !== 'shell' ||
  sortCall(checked, place, { outside: true }).kinds.some((kind) => kind !== 'read')

/** What a report-back is confirmed by (`reportBackOf`): the tool's two names and what it was given, wherever it ran. */
const calledAs = (call: CheckedCall): [string, string, string] | [null, null, null] =>
  call.tool === 'mcp' || call.tool === 'own'
    ? [
        modelName(call.tool === 'mcp' ? call : call.name),
        call.name,
        sha256(canonicalJson(call.args)),
      ]
    : [null, null, null]

const wasAsked = (sqlite: DatabaseSync, { agentId, runId, requestId }: Wanted): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM approvals WHERE profile = ?1 AND session_key = ?2 AND request_id = ?3
       UNION ALL SELECT 1 FROM approval_list_calls WHERE request_id = ?3`,
    )
    .get(agentId, runId, requestId) !== undefined
