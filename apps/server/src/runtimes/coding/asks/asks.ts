import type { ApprovalChoice } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../../db/index.ts'
import { closeApproval } from '../../../domain/approval-runs.ts'
import { readApprovalRow, WITH_THE_RUN } from '../../../domain/approval-store.ts'
import { readBaseline, readOverrides } from '../../../domain/team-rules.ts'
import type { DomainEventDraft, Ingest } from '../../../hub/ingest.ts'
import { APPROVAL_WAIT_MS } from '../../score/tools/limits.ts'
import {
  UNCHECKED,
  type AskAnswer,
  type AskedQuestion,
  type Asker,
  type Sender,
} from './ask-session.ts'
import { effectiveLimits } from '../../../domain/subagents.ts'
import { allowByList, entryOf, type OnList } from '../long-work/list-store.ts'
import type { Kept } from './protected.ts'
import { judgeQuestion } from './question.ts'
import type { Asking, Judged } from './question-types.ts'
import {
  allowByCard,
  allowByGrant,
  goOn,
  goOnMeanwhile,
  look,
  putCard,
  requestIdOf,
  setAsking,
  settingsOf,
  stepOf,
  type Asked,
  type AskRun,
  type Seen,
} from './store.ts'
import type { AskClock } from './turn-clock.ts'
import { nameOf, withReason, withSender } from './reason.ts'

// From a question of a coding program to its answer (RT.CC-11): judge it, put the card there, wait, read the answer again from
// the database, write the "allow" down, and only then let it go out. Every other way through here ends in a "deny".

export interface AsksDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  kept: () => Kept
  contentOf: Asking['contentOf']
  onError?: ((error: unknown) => void) | undefined
  /** How long one question waits. */
  waitMs?: number | undefined
  /** How long after the program let go of a question its card stays: a Stop says better why it closed. */
  graceMs?: number | undefined
}

/** A turn that may ask, as it was started. */
export interface AskTurn extends AskRun {
  /** The program's name for the card. */
  label: string
  folder: string
  clock: AskClock
  /** Told whenever it begins or ends to wait for the person. */
  waits?: ((waits: boolean) => void) | undefined
  /** Long work: a card stays after its time, and the program goes on with other work meanwhile. */
  long?: LongAsks | undefined
}
export interface LongAsks {
  /** Something for the program to read when it has a moment. */
  tell(text: string): void
  /** Whether a card stays open that nobody waits at. */
  open(open: boolean): void
  /** The checks of its folder are as they were tried: without that the list of commands allows nothing (decision 245). */
  rulesHold(): boolean
}

interface OpenTurn extends AskTurn {
  settings: string
  /** Stopping or over: nothing is allowed any more. */
  over: boolean
  used: Set<string>
  /** Cards that stayed after their time, by their id: two may ask for the same. */
  kept: Map<string, Card>
}
interface Card {
  approvalId: string
  asked: Asked
  /** What "always for this agent" would add. */
  entry: OnList | null
  /** The rules as they were when it was put there. */
  rules: string
  from: Sender | undefined
}
interface Waiting {
  turn: OpenTurn
  asked: Asked
  /** Makes the question look at its row. It says nothing about the answer. */
  wake(): void
}

const deny = (message: string): AskAnswer => ({ behavior: 'deny', message })
const STOPPED = 'This turn was stopped, so this wasn’t allowed.'
const SAID: Record<Exclude<Seen, 'yes'>, string> = {
  no: "The person didn't allow this.",
  expired: "Nobody answered in time, so this wasn't allowed.",
  changed: "The agent's settings changed, so this wasn't allowed.",
  stopped: STOPPED,
  pending: UNCHECKED,
}
const CHANGED =
  'What this would do has changed since the person was asked, like the file it runs, so it wasn’t allowed. Ask again.'
const NO_TIME =
  'This turn has waited for the person as long as it may, so nobody was asked. Say in your reply what is left to do.'
const NOT_NOW =
  'Nobody has answered yet, so not now. Go on with other work that doesn’t need this. The question stays open, and you are told of the answer. Don’t look for another way to do it.'
/** The same for one of the program's own agents: Score can't write to it. */
const NOT_NOW_OWN =
  'Nobody has answered yet, so not now. Go on with other work that doesn’t need this. The question stays open, and the agent that started you is told of the answer. Say in your answer what is left. Don’t look for another way to do it.'
const GONE = 'What you asked before can’t be allowed any more. Ask again if you still need it:'
const ANSWERED: Record<Exclude<Seen, 'pending'>, string> = {
  yes: 'The person has now allowed what you asked before. If you still need it, do exactly the same again, and it runs:',
  no: 'The person said no to what you asked before. Don’t do it, and don’t look for another way:',
  ...{ expired: GONE, changed: GONE, stopped: GONE },
}
/** Whose question it was: the turn itself hears the answer, and only it can reach its own agents. */
const toldTo = (from: Sender | undefined, seen: Exclude<Seen, 'pending'>): string =>
  from
    ? `This is about a question of your own agent ${nameOf(from)} (${from.id}), not about one of yours. It works in ${from.folder}, and the answer is only for that folder. Pass it on to that agent. ${ANSWERED[seen]}`
    : ANSWERED[seen]
const NO_OWN_AGENTS =
  'The person has switched off agents of your own for you. Do this work yourself.'
const folderOf = (turn: AskTurn, { from }: AskedQuestion) => from?.folder ?? turn.folder
/** So much of a question as the program needs to know which one is meant. */
const NAMED_CHARS = 500
/** The program's stream names the step a moment before or after the question comes. */
const STEP_TRIES = 10
const STEP_EVERY_MS = 100

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export class CodingAsks {
  private readonly turns = new Map<string, OpenTurn>()
  private readonly waiting = new Map<string, Waiting>()
  private readonly unlisten: () => void
  private closed = false

  constructor(private readonly deps: AsksDeps) {
    this.unlisten = deps.ingest.onCommitted((events) => {
      for (const event of events)
        if (event.type === 'approval.updated') this.waiting.get(event.data.id)?.wake()
    })
  }

  /** What answers the questions of this turn; null when its agent isn't what it was started as. */
  begin(turn: AskTurn): Asker | null {
    const settings = settingsOf(this.deps.db.sqlite, turn.agentId)
    if (this.closed || settings === null) return null
    const open: OpenTurn = {
      ...turn,
      ...{ settings, over: false, used: new Set<string>(), kept: new Map<string, Card>() },
    }
    this.turns.set(turn.runId, open)
    return (question, signal) => this.ask(open, question, signal)
  }

  /** Stop was asked, or the program has ended: from now on nothing of this turn is allowed. Its cards close with the run. */
  stop(runId: string): void {
    const turn = this.turns.get(runId)
    if (!turn) return
    turn.over = true
    this.turns.delete(runId)
    for (const [id, one] of this.waiting)
      if (one.turn === turn) {
        one.wake()
        // Nobody waits at a card that stayed; it closes with the run.
        if (turn.kept.has(id)) this.waiting.delete(id)
      }
  }

  /** The engine's `deliverDecision`: `applied` only while a question waits here for exactly this request. */
  answered(req: {
    approvalId: string
    runId: string | null
    requestId: string
    choice: ApprovalChoice
  }): 'applied' | 'not_pending' {
    const one = this.waiting.get(req.approvalId)
    if (!one || this.closed || one.turn.over || one.asked.runId !== req.runId) return 'not_pending'
    const row = readApprovalRow(this.deps.db.sqlite, req.approvalId)
    return requestIdOf(one.asked) === req.requestId &&
      row?.command_digest === one.asked.question.digest &&
      row.choices.includes(req.choice)
      ? 'applied'
      : 'not_pending'
  }

  close(): void {
    this.closed = true
    for (const runId of [...this.turns.keys()]) this.stop(runId)
    this.unlisten()
  }

  private judge(sqlite: DatabaseSync, turn: OpenTurn, question: AskedQuestion): Judged {
    if (
      /^(?:Agent|Task)$/.test(question.tool) &&
      !effectiveLimits(sqlite, turn.agentId, turn.jobId).enabled
    )
      return { ok: false, message: NO_OWN_AGENTS }
    const never = [...readBaseline(sqlite).never, ...readOverrides(sqlite, turn.agentId).extraNever]
    const { kept, contentOf } = this.deps
    const folder = folderOf(turn, question)
    const own = question.from?.own ? { copy: folder } : {}
    const judged = judgeQuestion(question, {
      ...{ folder, kept: { ...kept(), ...own }, never, contentOf },
    })
    return judged.ok ? withSender(withReason(judged, question.why), question.from) : judged
  }

  private async submit(
    turn: OpenTurn,
    apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[],
  ): Promise<void> {
    await this.deps.ingest.submit({
      source: 'coding-asks',
      identity: `ask:${randomUUID()}`,
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })
  }

  private async ask(
    turn: OpenTurn,
    question: AskedQuestion,
    signal: AbortSignal,
  ): Promise<AskAnswer> {
    const { db } = this.deps
    const { toolUseId } = question
    const over = () => this.closed || turn.over || signal.aborted
    if (over()) return deny(STOPPED)
    // One question for one use of a tool, whatever became of the first.
    if (!/^[\w-]{1,128}$/.test(toolUseId) || turn.used.has(toolUseId)) return deny(UNCHECKED)
    turn.used.add(toolUseId)
    if (settingsOf(db.sqlite, turn.agentId) !== turn.settings) return deny(SAID.changed)
    const judged = db.read((sqlite) => this.judge(sqlite, turn, question))
    if (!judged.ok) return deny(judged.message)
    const { runId, agentId, jobId } = turn
    const asked: Asked = { runId, agentId, jobId, toolUseId, question: judged }
    const entry = turn.long ? entryOf(question, turn.folder) : null
    const listed = entry !== null && turn.long?.rulesHold() === true
    const allowed = db.durableTx((sqlite) => {
      const now = new Date().toISOString()
      return (listed && allowByList(sqlite, asked, entry, now)) || allowByGrant(sqlite, asked, now)
    })
    if (allowed) return { behavior: 'allow' }
    const kept = this.keptFor(turn, judged.digest)
    if (kept) return this.waitAt(turn, question, kept, over, signal)
    if (turn.clock.mayWait === 0) return deny(NO_TIME)
    for (let left = STEP_TRIES; left > 0 && !stepOf(db.sqlite, asked) && !over(); left -= 1)
      await pause(STEP_EVERY_MS)
    if (over()) return deny(STOPPED)
    const rules = db.read((sqlite) => this.rules(sqlite, turn))
    return this.waitAt(
      turn,
      question,
      { approvalId: randomUUID(), asked, entry, rules, from: question.from },
      over,
      signal,
    )
  }

  /** A card that stayed and asks for exactly this: one with a yes first, so that each yes is used once. */
  private keptFor(turn: OpenTurn, digest: string): Card | undefined {
    const same = [...turn.kept.values()].filter((card) => card.asked.question.digest === digest)
    return same.find((card) => !this.waiting.has(card.approvalId)) ?? same[0]
  }

  /** Waits at a card for its answer. One that isn't there yet is put there first. */
  private async waitAt(
    turn: OpenTurn,
    question: AskedQuestion,
    card: Card,
    over: () => boolean,
    signal: AbortSignal,
  ): Promise<AskAnswer> {
    const { db } = this.deps
    const { approvalId, asked, entry, rules } = card
    const long = turn.long !== undefined
    // Waits from before the card is there, so no answer to it can come too early.
    let woken = false
    let wake: () => void = () => undefined
    const onWake = () => {
      woken = true
      wake()
    }
    let there = turn.kept.delete(approvalId)
    if (there) this.tellOpen(turn)
    this.waiting.set(approvalId, { turn, asked, wake: onWake })
    signal.addEventListener('abort', onWake)
    turn.clock.pause()
    turn.waits?.(turn.clock.waits)
    let seen: Seen = 'stopped'
    let notNow = false
    try {
      const waitMs = Math.min(this.deps.waitMs ?? APPROVAL_WAIT_MS, turn.clock.mayWait)
      // Not by the computer's clock: set back, it would make this longer.
      const since = performance.now()
      if (there)
        await this.submit(turn, (sqlite, now) =>
          over() ? [] : setAsking(sqlite, turn.runId, approvalId, now),
        )
      else
        await this.submit(turn, (sqlite, now) => {
          if (over()) return []
          const drafts = putCard(
            sqlite,
            {
              ...asked,
              approvalId,
              entry,
              label: turn.label,
              folder: folderOf(turn, question),
              long,
            },
            {
              ...{ now, at: new Date().toISOString() },
              expiresAt: long ? WITH_THE_RUN : new Date(Date.now() + waitMs).toISOString(),
            },
          )
          there = drafts.length > 0
          return drafts
        })
      while (there) {
        woken = false
        if (over()) break
        seen = db.read((sqlite) => look(sqlite, approvalId, asked, turn.settings))
        if (seen !== 'pending') break
        const left = waitMs - (performance.now() - since)
        if (left <= 0 && long) {
          notNow = true
          break
        }
        if (left <= 0) {
          // An answer that was committed first stays: then the row isn't open any more.
          await this.closeCard(turn, approvalId, 'expired')
          seen = db.read((sqlite) => look(sqlite, approvalId, asked, turn.settings))
          break
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, left)
          wake = () => {
            clearTimeout(timer)
            resolve()
          }
          if (woken) wake()
        })
      }
    } catch (error) {
      this.deps.onError?.(error)
      seen = 'pending'
    } finally {
      this.waiting.delete(approvalId)
      signal.removeEventListener('abort', onWake)
      // Before the clock goes on: from here an answer to the card finds somebody again.
      if (notNow) this.keep(turn, card)
      turn.clock.resume()
      turn.waits?.(turn.clock.waits)
    }
    if (notNow) {
      await this.submit(turn, (sqlite, now) => this.worksOn(sqlite, turn, now))
      return deny(question.from ? NOT_NOW_OWN : NOT_NOW)
    }
    if (!there) return deny(seen === 'pending' ? UNCHECKED : STOPPED)
    if (over()) {
      if (!this.closed && !turn.over) void this.letGo(turn, approvalId)
      return deny(STOPPED)
    }
    if (seen === 'pending') {
      await this.closeCard(turn, approvalId, 'cancelled').catch((e: unknown) =>
        this.deps.onError?.(e),
      )
      return deny(UNCHECKED)
    }
    await this.submit(turn, (sqlite, now) => [
      ...goOn(sqlite, { runId: turn.runId, approvalId }, now),
      ...this.worksOn(sqlite, turn, now),
    ])
    if (seen !== 'yes') return deny(SAID[seen])
    // From here to the answer nothing waits, so a Stop comes either before all of it or after.
    if (over()) return deny(STOPPED)
    const last = db.durableTx((sqlite) => {
      // The rules, and where a file leads, may have changed since.
      const again = this.judge(sqlite, turn, question)
      if (!again.ok) return again.message
      if (again.digest !== asked.question.digest) return CHANGED
      const mayGrant = this.rules(sqlite, turn) === rules
      const now = new Date().toISOString()
      const { settings } = turn
      const said = allowByCard(sqlite, asked, { approvalId, settings, mayGrant, long }, now)
      return said === 'yes' ? null : SAID[said]
    })
    return last === null ? { behavior: 'allow' } : deny(last)
  }

  /** A card that stayed keeps no long turn from being at work: only a question somebody waits at does. */
  private worksOn(sqlite: DatabaseSync, turn: OpenTurn, now: string): DomainEventDraft[] {
    return turn.long && !turn.clock.waits ? goOnMeanwhile(sqlite, turn.runId, now) : []
  }

  /** The card stays, and whoever answers it finds the turn: the program hears of the answer, once. */
  private keep(turn: OpenTurn, card: Card): void {
    const { approvalId, asked } = card
    const { title, text } = asked.question
    turn.kept.set(approvalId, card)
    const wake = () => {
      if (this.closed || turn.over || turn.kept.get(approvalId) !== card) return
      const seen = this.deps.db.read((sqlite) => look(sqlite, approvalId, asked, turn.settings))
      if (seen === 'pending') return
      this.waiting.delete(approvalId)
      // A yes stays for the call that comes for it.
      if (seen !== 'yes') turn.kept.delete(approvalId)
      this.tellOpen(turn)
      const named = text.length > NAMED_CHARS ? `${text.slice(0, NAMED_CHARS)} …` : text
      turn.long?.tell(`${toldTo(card.from, seen)}\n${title}: ${named}`)
    }
    this.waiting.set(approvalId, { turn, asked, wake })
    this.tellOpen(turn)
    // It may have been answered in the same moment.
    wake()
  }

  private tellOpen(turn: OpenTurn): void {
    turn.long?.open([...turn.kept.values()].some((card) => this.waiting.has(card.approvalId)))
  }

  /** Rules that change while a card waits end what was allowed for a job; a yes from before must not begin that anew. */
  private rules(sqlite: DatabaseSync, turn: OpenTurn): string {
    const { mode, goAhead, never } = readBaseline(sqlite)
    return JSON.stringify([mode, goAhead, never, readOverrides(sqlite, turn.agentId)])
  }

  private async closeCard(
    turn: OpenTurn,
    approvalId: string,
    why: 'expired' | 'cancelled',
  ): Promise<void> {
    await this.submit(turn, (sqlite, now) => [
      ...closeApproval(sqlite, approvalId, why, new Date().toISOString()),
      ...goOn(sqlite, { runId: turn.runId, approvalId }, now),
    ])
  }

  /** The program doesn't wait any more. Mostly it is ending; when the run is still open after a moment, the card goes. */
  private async letGo(turn: OpenTurn, approvalId: string): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, this.deps.graceMs ?? 3_000).unref())
    if (this.closed || turn.over) return
    await this.closeCard(turn, approvalId, 'cancelled').catch((error: unknown) =>
      this.deps.onError?.(error),
    )
  }
}
