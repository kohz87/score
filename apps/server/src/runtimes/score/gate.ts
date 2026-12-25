import type { ApprovalChoice } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import { meetRules } from '../../domain/connector-sign-in/outside-files.ts'
import { closeApproval } from '../../domain/approval-runs.ts'
import { readApprovalRow } from '../../domain/approval-store.ts'
import { insertScoreApproval, mutate } from '../../domain/approval-writes.ts'
import { runDraft } from '../../domain/engine/run-records.ts'
import { approvalMessage } from '../../domain/message-runs.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import {
  forbiddenNow,
  isOpen,
  judge,
  look,
  startTool,
  type Card,
  type Seen,
  type Sources,
  type Wanted,
} from './gate-ledger.ts'
import { placeOfSearch } from './gate-facts.ts'
import { redact } from '../../redact.ts'
import { setRun } from './run-row.ts'
import { allow, type Allowed } from './tools/allowed.ts'
import { cardText, type Shown } from './tools/card.ts'
import { checkCall } from './tools/check-call.ts'
import { callDigest, placeFields, placeOfCall } from './tools/digest.ts'
import type { GateDecision } from './tools/gate-rules.ts'
import { APPROVAL_WAIT_MS } from './tools/limits.ts'
import type { NameTable } from './tools/names.ts'
import type { AskedCall, Place } from './tools/types.ts'
import { RULES_CALL } from './tools/workspace-rules.ts'
import type { Clock } from './types.ts'

// The only way to a tool (RT-runtime.md 7.1): ask the table, ask the person, read the answer again from the database, commit
// the start, and only then give a permission.

export type GateAnswer =
  { do: 'run'; allowed: Allowed } | { do: 'refused'; text: string } | { do: 'stopped' }

export interface GateRun {
  agentId: string
  sessionId: string
  jobId: string
  /** The helper that asks; without it the turn itself. */
  helperId?: string | undefined
  /** Where the turn works. When the agent's settings say another place, nothing runs. */
  place: Place
  /** The names of the request that the calls answer. */
  table: NameTable
}

export interface Gate {
  ask(call: AskedCall, run: GateRun, signal: AbortSignal): Promise<GateAnswer>
  /** The one read of the workspace's AGENTS.md at the start of a turn. Throws when the run isn't open. */
  allowRulesRead(run: Omit<GateRun, 'table'> & { runId: string }): Allowed
  /** The engine's `deliverDecision`: `applied` only when a call waits here for exactly this request. */
  answered(req: {
    approvalId: string
    runId: string | null
    requestId: string
    choice: ApprovalChoice
  }): 'applied' | 'not_pending'
  /** How a started tool ended. */
  ended(requestId: string, state: 'ok' | 'error' | 'unknown'): void
  /** Whether a call of the run waits for the person. */
  waiting(runId: string): boolean
  /** The run is stopping: nothing of it starts any more. */
  close(runId: string): void
}

export interface GateDeps extends Sources {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  clock: Clock
  /** A call of the run began to wait for the person. */
  paused(this: void, runId: string): void
  /** Called once after each `paused` unless the run was stopped: resolves when the run has a place again. */
  resume(this: void, runId: string, signal: AbortSignal): Promise<void>
  onError(this: void, error: unknown): void
}

interface Waiting {
  approvalId: string
  runId: string
  wanted: Wanted
  digest: string
  /** Makes the call look at its row. It says nothing about the answer. */
  wake(): void
}

const UNCHECKED = "Score couldn't check this call, so it didn't run it."
const REFUSED: Record<Exclude<Seen, 'go' | 'stopped'>, string> = {
  refused: "The person didn't allow this.",
  expired: "Nobody answered within an hour, so this wasn't allowed.",
  changed: "The agent's settings changed.",
  never:
    "The person's rule for this is Never by now. Don't try it another way. Say what you would have done, and leave it to them.",
  pending: UNCHECKED,
}
/** The question of the table, with what was read for it at that moment. */
type Question = Extract<GateDecision, { do: 'ask' }> & { shown: Shown | null; settings: string }
const refused = (text: string): GateAnswer => ({ do: 'refused', text })
const STOPPED: GateAnswer = { do: 'stopped' }

const running = (sqlite: DatabaseSync, runId: string, now: string): DomainEventDraft[] =>
  setRun(sqlite, runId, now, { status: 'running' }) ? [runDraft(sqlite, runId)] : []

export function createGate(deps: GateDeps): Gate {
  const { db, ingest, clock, onError } = deps
  const waiting = new Map<string, Waiting>()
  const closed = new Set<string>()
  const iso = () => new Date(clock.now()).toISOString()

  ingest.onCommitted((events) => {
    for (const event of events) {
      if (event.type === 'approval.updated')
        for (const call of waiting.values()) if (call.approvalId === event.data.id) call.wake()
      // A rule may have changed: what it forbids now asks nobody any more.
      if (event.type === 'home.changed')
        for (const call of waiting.values()) closeForbidden(call, 'keep')
    }
  })

  const submit = async (
    wanted: Wanted,
    apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[],
  ): Promise<void> => {
    await ingest.submit({
      source: `score:${wanted.agentId}`,
      identity: `gate:${randomUUID()}`,
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })
  }

  const start = (wanted: Wanted, card: Card | null): GateAnswer => {
    let begun: ReturnType<typeof startTool>
    try {
      // On disk before the tool starts, and with it the answer that was committed before.
      begun = db.durableTx((sqlite) => startTool(sqlite, wanted, card, deps, iso()))
    } catch (error) {
      onError(error)
      return refused(UNCHECKED)
    }
    if (!begun.ok)
      return begun.seen === 'stopped' ? STOPPED : refused(begun.text ?? REFUSED[begun.seen])
    const { checked: call, place, requestId, runId, agentId, helperId } = wanted
    return {
      do: 'run',
      allowed: allow({ call, place, digest: begun.digest, requestId, runId, agentId, helperId }),
    }
  }

  /** Puts the card into the approvals; null when the run was over before that. */
  const putCard = async (
    wanted: Wanted,
    decision: Question,
    over: () => boolean,
  ): Promise<(Card & { expiresAt: number }) | null> => {
    const { checked, place, agentId, runId, requestId } = wanted
    const { shown, keys, grantKey, settings } = decision
    if (!shown?.ok) throw new Error('A call that is not shown whole never becomes a card')
    // The path of an address can look like a key. It is hidden here as in `shown`, or the row would be refused.
    const call = checked.tool === 'mcp' ? { ...checked, address: redact(checked.address) } : checked
    const { title, description, grant } = cardText(
      ...([call, place, decision.reason, keys, decision.covers] as const),
    )
    const approvalId = randomUUID()
    const expiresAt = clock.now() + APPROVAL_WAIT_MS
    let put = false
    await submit(wanted, (sqlite, now) => {
      if (over() || !setRun(sqlite, runId, now, { status: 'waiting_for_approval' })) return []
      put = true
      const at = iso()
      return [
        ...mutate(sqlite, at, {}, () =>
          insertScoreApproval(sqlite, {
            id: approvalId,
            agentId,
            runId,
            requestId,
            digest: callDigest(checked, place),
            command: shown.text,
            description: `${title}\n${description}`,
            grant,
            place,
            patternKeys: keys,
            createdAt: at,
            expiresAt: new Date(expiresAt).toISOString(),
          }),
        ),
        runDraft(sqlite, runId),
        ...approvalMessage(sqlite, approvalId, at),
      ]
    })
    return put ? { approvalId, grantKey, settings, expiresAt } : null
  }

  /** Looks at the row at each wake, whoever caused it, until the row says how it ended. */
  const untilAnswered = async (
    wanted: Wanted,
    card: Card & { expiresAt: number },
    over: () => boolean,
    signal: AbortSignal,
  ): Promise<Seen> => {
    const { approvalId } = card
    const seen = () => db.read((sqlite) => look(sqlite, approvalId, wanted, deps))
    let wake: () => void = () => undefined
    const onAbort = () => wake()
    signal.addEventListener('abort', onAbort)
    waiting.set(wanted.requestId, {
      approvalId,
      runId: wanted.runId,
      wanted,
      digest: callDigest(wanted.checked, wanted.place),
      wake: onAbort,
    })
    try {
      for (;;) {
        const woken = new Promise<void>((resolve) => (wake = resolve))
        if (over()) return 'stopped'
        const now = seen()
        if (now !== 'pending') return now
        const left = card.expiresAt - clock.now()
        if (left <= 0) {
          // An answer that was committed first stays: then the row isn't open any more.
          await submit(wanted, (sqlite) => closeApproval(sqlite, approvalId, 'expired', iso()))
          return seen()
        }
        const timer = new AbortController()
        void clock.sleep(left, timer.signal).then(wake, () => undefined)
        await woken
        timer.abort()
      }
    } finally {
      waiting.delete(wanted.requestId)
      signal.removeEventListener('abort', onAbort)
    }
  }

  /** After an error while a call waited: its card goes, and the run goes on. Tried twice: the first error may be over. */
  const giveUp = async (wanted: Wanted, approvalId: string): Promise<void> => {
    for (let left = 2; left > 0; left -= 1)
      try {
        await submit(wanted, (sqlite, now) => [
          ...closeApproval(sqlite, approvalId, 'cancelled', iso()),
          ...running(sqlite, wanted.runId, now),
        ])
        return
      } catch (error) {
        onError(error)
      }
  }

  /** Whether a yes to this card would start nothing. Then it is closed, and says why, before any answer to it can count. */
  const closeForbidden = ({ wanted, approvalId }: Waiting, unread: 'keep' | 'close'): boolean => {
    let why: Parameters<typeof closeApproval>[2] | null
    try {
      why = db.read((sqlite) => forbiddenNow(sqlite, wanted, deps))
    } catch (error) {
      onError(error)
      why = unread === 'close' ? 'cancelled' : null
    }
    if (why === null) return false
    const reason = why
    submit(wanted, (sqlite) => closeApproval(sqlite, approvalId, reason, iso())).catch(
      (error: unknown) => {
        onError(error)
        return giveUp(wanted, approvalId)
      },
    )
    return true
  }

  const askPerson = async (
    wanted: Wanted,
    decision: Question,
    over: () => boolean,
    signal: AbortSignal,
  ): Promise<GateAnswer> => {
    const { runId } = wanted
    let card: Awaited<ReturnType<typeof putCard>>
    try {
      card = await putCard(wanted, decision, over)
    } catch (error) {
      onError(error)
      return refused(UNCHECKED)
    }
    if (!card) return STOPPED
    let seen: Seen
    let failed = false
    try {
      deps.paused(runId)
      seen = await untilAnswered(wanted, card, over, signal)
      if (seen !== 'stopped') await submit(wanted, (sqlite, now) => running(sqlite, runId, now))
    } catch (error) {
      onError(error)
      seen = 'refused'
      failed = true
      // A run that is stopping ends its cards itself.
      if (!over()) await giveUp(wanted, card.approvalId)
    }
    if (over() || seen === 'stopped') return STOPPED
    try {
      // Also after a "no": the turn goes on. Without a place it can't, so another error than a stop is the caller's.
      await deps.resume(runId, signal)
    } catch (error) {
      if (over()) return STOPPED
      throw error
    }
    if (over()) return STOPPED
    if (seen !== 'go') return refused(failed ? UNCHECKED : REFUSED[seen])
    return start(wanted, card)
  }

  return {
    async ask(asked, run, signal) {
      const over = () => signal.aborted || closed.has(asked.runId)
      if (over()) return STOPPED
      let wanted: Wanted
      let judged: ReturnType<typeof judge>
      try {
        const { requestId, runId, step, call } = asked
        if (requestId !== `${runId}:${step}:${call}`)
          throw new Error('This request id is not of this call')
        // A copy: what the caller changes later isn't what the person was asked.
        const { agentId, sessionId, jobId, helperId } = run
        const who = { agentId, sessionId, jobId, helperId }
        const browser = helperId === undefined ? deps.browser?.now(who) : undefined
        const found = db.read((sqlite) => deps.search?.(sqlite))
        const search = found && placeOfSearch(found)
        const checked = checkCall(asked.name, asked.args, run.table, browser, search)
        if (!checked.ok) return refused(checked.text)
        const place = placeOfCall(checked.call, run.place)
        wanted = { requestId, runId, step, call, ...who, checked: checked.call, place }
        judged = db.read((sqlite) => judge(sqlite, wanted, deps))
      } catch (error) {
        onError(error)
        return refused(UNCHECKED)
      }
      const { decision, shown, settings } = judged
      if (decision.do === 'run') return start(wanted, null)
      if (decision.do === 'ask')
        return askPerson(wanted, { ...decision, shown, settings }, over, signal)
      return refused(decision.text)
    },
    allowRulesRead({ runId, agentId, sessionId, jobId, place: given }) {
      const place = placeFields(given)
      const requestId = `${runId}:0:0`
      const wanted = { requestId, runId, step: 0, call: 0, agentId, sessionId, jobId, place }
      const digest = db.read((sqlite) => {
        if (closed.has(runId) || !isOpen(sqlite, wanted)) throw new Error('This run is not open')
        const now = judge(sqlite, { ...wanted, checked: RULES_CALL }, deps)
        if (now.decision.do !== 'run') throw new Error(REFUSED.pending)
        return now.digest!
      })
      // Before they are read, as with every other file.
      db.tx((sqlite) => meetRules(sqlite, jobId, place.folder))
      return allow({ call: RULES_CALL, place, digest, requestId, runId, agentId })
    },
    answered({ approvalId, runId, requestId, choice }) {
      const call = waiting.get(requestId)
      if (!call || call.approvalId !== approvalId || call.runId !== runId || closed.has(runId))
        return 'not_pending'
      const row = readApprovalRow(db.sqlite, approvalId)
      if (row?.command_digest !== call.digest || !row.choices.includes(choice)) return 'not_pending'
      return choice !== 'deny' && closeForbidden(call, 'close') ? 'not_pending' : 'applied'
    },
    ended(requestId, state) {
      db.tx((sqlite) => {
        sqlite
          .prepare(
            "UPDATE score_tool_runs SET state = ?, ended_at = ? WHERE request_id = ? AND state = 'started'",
          )
          .run(state, iso(), requestId)
      })
    },
    waiting: (runId) => [...waiting.values()].some((call) => call.runId === runId),
    close(runId) {
      // The database refuses a run that has ended, so only the ones that are still ending are kept.
      const live = db.sqlite.prepare(
        "SELECT 1 FROM runs WHERE id = ? AND status IN ('queued', 'running', 'waiting_for_approval')",
      )
      for (const id of closed) if (live.get(id) === undefined) closed.delete(id)
      closed.add(runId)
      for (const call of waiting.values()) if (call.runId === runId) call.wake()
    },
  }
}
