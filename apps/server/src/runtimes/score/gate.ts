import type { ApprovalChoice } from '@score/contract'
import { insertScoreApproval } from '../../domain/approval-writes.ts'
import { meetRules } from '../../domain/connector-sign-in/outside-files.ts'
import { readApprovalRow } from '../../domain/approval-store.ts'
import { saysReadOnly } from '../../domain/mcp-servers/tools.ts'
import { mcpServerRow } from '../../domain/mcp-servers/store.ts'
import { MCP_SAID } from '../../net/mcp-errors.ts'
import { redact } from '../../redact.ts'
import { mayCoverNext } from './actions/next-ones.ts'
import { placeOfSearch } from './gate-facts.ts'
import {
  isOpen,
  judge,
  startTool,
  type Card,
  type Next,
  type Seen,
  type Wanted,
} from './gate-ledger.ts'
import {
  coversNext,
  endOtherShapes,
  insertList,
  saidYesBefore,
  type ListedWanted,
} from './gate-lists.ts'
import { createServerGate, noteEnded, type ServerGate } from './gate-server.ts'
import { createWaiting, type NewCard, type WaitDeps } from './gate-wait.ts'
import { allow, type Allowed } from './tools/allowed.ts'
import { cardText, type Shown } from './tools/card.ts'
import { checkCall } from './tools/check-call.ts'
import { callDigest, placeFields, placeOfCall, sha256 } from './tools/digest.ts'
import type { GateDecision } from './tools/gate-rules.ts'
import { argumentsOf, type CallWords, type KnownItems } from './tools/known-items.ts'
import { listCommand, listGrant, listTitle } from './tools/list-card.ts'
import type { NameTable } from './tools/names.ts'
import type { AskedCall, Place } from './tools/types.ts'
import { RULES_CALL } from './tools/workspace-rules.ts'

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
  /**
   * The same for calls of one connector's tool, asked on one card (RT.R3-31). Each answer is a function, for the moment that
   * call begins: only then it gets its row and its permission, after every check once more.
   */
  askList(
    calls: readonly AskedCall[],
    run: GateRun,
    signal: AbortSignal,
  ): Promise<'stopped' | readonly (() => GateAnswer)[]>
  /** What the servers of running calls ask, and what a person said to it (`gate-server.ts`). */
  server: ServerGate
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
  /** The same on the cards the call stands on, with the reason; `said`: these are the server's words. */
  noted(
    requestId: string,
    state: 'ok' | 'error' | 'unknown',
    why?: { by: 'server' | 'score'; words: string },
  ): Promise<void>
  /** Whether a call of the run waits for the person. */
  waiting(runId: string): boolean
  /** The run is stopping: nothing of it starts any more. */
  close(runId: string): void
}

export interface GateDeps extends WaitDeps {
  /** What the run read about the things a call names. Left out: cards show the arguments. */
  known?: Pick<KnownItems, 'wordsOf'> | undefined
}

const UNCHECKED = "Score couldn't check this call, so it didn't run it."
const REFUSED: Record<Exclude<Seen, 'go' | 'stopped'>, string> = {
  refused: "The person didn't allow this.",
  left_out: 'The person left this one out of the list. Leave it as it is.',
  expired: "Nobody answered within an hour, so this wasn't allowed.",
  changed: "The agent's settings changed.",
  other_tool: MCP_SAID.changed,
  never:
    "The person's rule for this is Never by now. Don't try it another way. Say what you would have done, and leave it to them.",
  pending: UNCHECKED,
}
/** The question of the table, with what was read for it at that moment. */
type Question = Extract<GateDecision, { do: 'ask' }> & { shown: Shown | null; settings: string }
type Judged = { wanted: Wanted; question: Question }
const refused = (text: string): GateAnswer => ({ do: 'refused', text })
const STOPPED: GateAnswer = { do: 'stopped' }

export function createGate(deps: GateDeps): Gate {
  const { db, clock, onError } = deps
  const closed = new Set<string>()
  const cards = createWaiting(deps, (runId) => closed.has(runId))
  const { waiting } = cards
  const running = new Map<string, { wanted: Wanted; listing: () => CallWords }>()
  const iso = () => new Date(clock.now()).toISOString()

  const start = (wanted: Wanted, card: Card | Next | null): GateAnswer => {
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
    running.set(requestId, { wanted, listing: () => wordsOf(wanted) })
    return {
      do: 'run',
      allowed: allow({ call, place, digest: begun.digest, requestId, runId, agentId, helperId }),
    }
  }

  /** The words of the card for these calls, which are all of one kind when there are several. */
  const newCard = (judged: readonly Judged[]): NewCard => {
    const [{ wanted, question }] = judged as [Judged]
    const shown = judged.map((one) => {
      if (!one.question.shown?.ok)
        throw new Error('A call that is not shown whole never becomes a card')
      return one.question.shown.text
    })
    const { checked, place, agentId, runId } = wanted
    const { keys, reason, covers } = question
    // The path of an address can look like a key. It is hidden here as in `shown`, or the row would be refused.
    const call = checked.tool === 'mcp' ? { ...checked, address: redact(checked.address) } : checked
    const { title, description, grant } = cardText(call, place, reason, keys, covers)
    const digests = judged.map((one) => callDigest(one.wanted.checked, one.wanted.place))
    const calls = judged.map((one) => one.wanted)
    return {
      calls,
      requestId: wanted.requestId,
      digest: digests.length === 1 ? digests[0]! : sha256(digests.join('\n')),
      insert(sqlite, row) {
        const ask = (words: string) => ({
          ...{ ...row, agentId, runId, grant, place, patternKeys: keys },
          ...{ command: listCommand(shown), description: `${words}\n${description}` },
        })
        if (checked.tool !== 'mcp') return insertScoreApproval(sqlite, ask(title))
        const label = mcpServerRow(sqlite, checked.serverId)?.label ?? checked.serverId
        const listed = calls.map((each, at) => listing(each, shown[at]!))
        const [first] = listed as [ListedWanted]
        const says = saysReadOnly(sqlite, checked)
        endOtherShapes(sqlite, first)
        const words = ask(listTitle(checked, calls.length, label) ?? title)
        const covered = covers === 'once' ? null : listGrant(call as ListedWanted['checked'], label)
        insertList(
          sqlite,
          { ...words, grant: covered },
          {
            server: { id: checked.serverId, label },
            calls: listed,
            offersNext:
              calls.length === 1 &&
              saidYesBefore(sqlite, first) &&
              mayCoverNext(first.checked, says),
          },
        )
      },
    }
  }
  const wordsOf = ({ checked, runId }: Wanted): CallWords => {
    if (checked.tool !== 'mcp') throw new Error('Only calls of connectors stand in a list')
    const { serverId, args } = checked
    return deps.known?.wordsOf({ runId, serverId }, args) ?? { names: [], args: argumentsOf(args) }
  }
  const listing = (wanted: Wanted, shown: string): ListedWanted => {
    const checked = wanted.checked as ListedWanted['checked']
    const digest = callDigest(checked, wanted.place)
    return { ...wanted, checked, digest, listing: { ...wordsOf(wanted), shown } }
  }

  /** One card for them. What it gives back is asked for once the call begins. */
  const askPerson = async (
    judged: readonly Judged[],
    signal: AbortSignal,
  ): Promise<'stopped' | (() => GateAnswer)[]> => {
    let card: NewCard
    try {
      card = newCard(judged)
    } catch (error) {
      onError(error)
      return judged.map(() => () => refused(UNCHECKED))
    }
    const answer = await cards.ask(card, signal)
    if (answer.is === 'stopped') return 'stopped'
    if (answer.is !== 'answered') return judged.map(() => () => refused(UNCHECKED))
    const { approvalId, seen } = answer
    return judged.map(({ wanted, question: { grantKey, settings } }, at) => () => {
      const now = seen[at]!
      if (now === 'stopped') return STOPPED
      return now === 'go'
        ? start(wanted, { approvalId, grantKey, settings })
        : refused(REFUSED[now])
    })
  }

  type Checked = { wanted: Wanted; judged: ReturnType<typeof judge> } | { text: string }
  const check = (asked: AskedCall, run: GateRun): Checked => {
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
      if (!checked.ok) return { text: checked.text }
      const place = placeOfCall(checked.call, run.place)
      const wanted = { requestId, runId, step, call, ...who, checked: checked.call, place }
      return { wanted, judged: db.read((sqlite) => judge(sqlite, wanted, deps)) }
    } catch (error) {
      onError(error)
      return { text: UNCHECKED }
    }
  }

  const askList: Gate['askList'] = async (calls, run, signal) => {
    if (calls.some(({ runId }) => signal.aborted || closed.has(runId))) return 'stopped'
    const answers: (() => GateAnswer)[] = []
    const asks: { at: number; judged: Judged }[] = []
    for (const [at, asked] of calls.entries()) {
      const checked = check(asked, run)
      if ('text' in checked) {
        answers[at] = () => refused(checked.text)
        continue
      }
      const { wanted, judged } = checked
      const { decision, shown, settings } = judged
      if (decision.do === 'run') answers[at] = () => start(wanted, null)
      else if (decision.do === 'ask') {
        const nextOf = db.read((sqlite) => coversNext(sqlite, wanted))
        if (nextOf !== null && shown?.ok) {
          const call = listing(wanted, shown.text)
          answers[at] = () => start(wanted, { nextOf, call })
        } else asks.push({ at, judged: { wanted, question: { ...decision, shown, settings } } })
      } else answers[at] = () => refused(decision.text)
    }
    if (asks.length > 0) {
      // One card holds what is asked for one reason: a rule may ask about one of them for another.
      const cardsOf = Map.groupBy(asks, ({ judged: { question } }) => {
        const { reason, keys, covers, grantKey } = question
        return JSON.stringify([reason, keys, covers ?? null, grantKey])
      })
      for (const group of cardsOf.values()) {
        const answered = await askPerson(
          group.map(({ judged }) => judged),
          signal,
        )
        if (answered === 'stopped') return 'stopped'
        group.forEach(({ at }, index) => (answers[at] = answered[index]!))
      }
    }
    return answers.map((answer, at) => () => {
      const { runId } = calls[at]!
      return signal.aborted || closed.has(runId) ? STOPPED : answer()
    })
  }

  return {
    async ask(asked, run, signal) {
      const answers = await askList([asked], run, signal)
      return answers === 'stopped' ? STOPPED : answers[0]!()
    },
    askList,
    server: createServerGate(deps, cards, running),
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
      return choice !== 'deny' && cards.closeForbidden(call, 'close') ? 'not_pending' : 'applied'
    },
    ended(requestId, state) {
      running.delete(requestId)
      db.tx((sqlite) => {
        sqlite
          .prepare(
            "UPDATE score_tool_runs SET state = ?, ended_at = ? WHERE request_id = ? AND state = 'started'",
          )
          .run(state, iso(), requestId)
      })
    },
    noted: (requestId, state, why) => noteEnded(deps, cards, requestId, state, why),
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
