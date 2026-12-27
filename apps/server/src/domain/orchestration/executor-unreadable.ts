import {
  OrchestrationSummarySchema,
  WorkflowRunSummarySchema,
  type OrchestrationSummary,
  type WorkflowRunSummary,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import { cantBeRead, eachRow, readApart } from '../../db/row-by-row.ts'
import { workflowSummaryOf } from '../workflows/views.ts'
import { runApart, touch, type Ctx } from './ctx.ts'
import { stopRun } from './decisions.ts'
import { activeStepCounts } from './ops.ts'
import { addHistory, isTerminalStatus, OrchRowSchema, requireOrch, type OrchRow } from './store.ts'
import {
  goOn,
  isUnreadable,
  keepSends,
  liveRunIds,
  LONG_MS,
  pauseUnreadable,
  requireHead,
  runHead,
  runHeads,
  stuckSince,
  type RunHead,
} from './unreadable-runs.ts'
import { plainLeadSummary, plainWorkflowSummary } from './unreadable-views.ts'
import { summaryOf } from './views.ts'

import type { OrchestratorRuntime } from './executor-runtime.ts'

const named = (id: string): string => `Run ${id}`
const SAID = 'Score can’t read this run, so nothing of it can be changed. Try again, or stop it.'
/** So long without an error, while Score looks, means that it is over. */
const LAPSE_MS = 2 * 60_000
/** Of the time between two looks at most this much counts: the computer may have slept, and nobody looked. */
const LOOK_MS = LAPSE_MS / 2

type RunSummary = OrchestrationSummary | WorkflowRunSummary

/** What a transaction found of each run, kept by the executor only once it is committed. */
export interface Staged {
  fingerprints: Map<string, string>
  ownership: Map<string, string>
}

// Each run by itself: what is wrong with one takes back its own work, pauses it with a plain reason, and is told once.
export const unreadableMethods = {
  /** One run's work of a pass over all. False when the run couldn't be read; it is paused then. */
  eachRun(this: OrchestratorRuntime, ctx: Ctx, id: string, work: () => void): boolean {
    const done = runApart(ctx, work)
    if (!done.ok) this.cantRead(ctx, id, done.error)
    return done.ok
  },

  /** The person answers: what is still wrong with the run is told again. */
  askedAgain(this: OrchestratorRuntime, id: string): void {
    this.troubles.forget(named(id))
  },

  /**
   * What went wrong with one run, wherever: every failure of one comes here. When something stored of it can't be read it is
   * paused. Any other error is Score's own, so the run is left out of this pass alone and the next one tries it again; once that
   * has lasted long, it waits for the person. One that stops is ended. Whether the run stands elsewhere now.
   */
  cantRead(this: OrchestratorRuntime, ctx: Ctx, id: string, error: unknown): boolean {
    this.troubles.tell(named(id), error)
    if (cantBeRead(error)) return pauseUnreadable(ctx, id) || this.endAnyway(ctx, id)
    const at = this.nowMs()
    const told = stuckSince(ctx.sqlite, id)
    const since = this.failing.get(id)?.from ?? (told ? Date.parse(told) : at)
    this.failing.set(id, { from: since, at, fine: 0 })
    if (at - since < LONG_MS) return false
    if (this.endAnyway(ctx, id)) return true
    if (!told) {
      addHistory(ctx.sqlite, id, 'stuck', {}, new Date(since).toISOString())
      touch(ctx, id)
    }
    return false
  },

  /** Nothing went wrong with it for a while, so it no longer waits for the person. After a restart it has that while again. */
  lookAgain(this: OrchestratorRuntime, ctx: Ctx, id: string): void {
    const at = this.nowMs()
    const told = stuckSince(ctx.sqlite, id)
    const seen =
      this.failing.get(id) ?? (told ? { from: Date.parse(told), at, fine: 0 } : undefined)
    if (!seen) return
    const fine = seen.fine + Math.max(0, Math.min(at - seen.at, LOOK_MS))
    if (fine < LAPSE_MS) return void this.failing.set(id, { ...seen, at, fine })
    this.failing.delete(id)
    if (told) addHistory(ctx.sqlite, id, 'unstuck', {}, ctx.now)
  },

  /** `settle` for one run, whatever is stored of it. */
  settleApart(this: OrchestratorRuntime, ctx: Ctx, id: string): boolean {
    const head = runHead(ctx.sqlite, id)
    if (!head || isTerminalStatus(head.status)) return false
    this.lookAgain(ctx, id)
    let changed = false
    // One that is paused for it keeps its gates and waits for the person.
    if (!isUnreadable(head)) {
      const done = runApart(ctx, () => this.settle(ctx, id))
      changed = done.ok ? done.value : this.cantRead(ctx, id, done.error)
      if (head.status === 'stopping')
        return changed || (this.stopsLong(ctx, head) && this.endAnyway(ctx, id))
      if (done.ok) return changed
    }
    // But not past its deadline.
    if (head.status === 'finishing' || head.deadline_at === null || ctx.now < head.deadline_at)
      return changed
    return this.eachRun(ctx, id, () => stopRun(ctx, id, 'deadline'))
  },

  /** The event of a touched run that changed: as much as can be read of it. */
  announceApart(this: OrchestratorRuntime, ctx: Ctx, staged: Staged, id: string) {
    if (!isUnreadable(runHead(ctx.sqlite, id)!)) {
      const full = runApart(ctx, () => this.upsertOf(ctx, staged, id))
      if (full.ok) return full.value
      staged.fingerprints.delete(id)
      staged.ownership.delete(id)
      this.cantRead(ctx, id, full.error)
    }
    const plain = runApart(ctx, () => this.upsertOf(ctx, staged, id, true))
    if (plain.ok) return plain.value
    this.troubles.tell(`What is shown of ${named(id)}`, plain.error)
    return []
  },

  /** A newer Score, or a row that was put right: each run is tried once more. One that still can't be read stays as it was. */
  readAllAgain(this: OrchestratorRuntime, ctx: Ctx): void {
    for (const id of liveRunIds(ctx.sqlite)) {
      const head = runHead(ctx.sqlite, id)!
      if (!isUnreadable(head)) continue
      const read = runApart(ctx, () => {
        goOn(ctx, head)
        this.settle(ctx, id)
        this.upsertOf(ctx, { fingerprints: new Map(), ownership: new Map() }, id)
      })
      if (!read.ok) this.troubles.tell(named(id), read.error)
    }
  },

  // ------------------------------------------------------------------------------------------------------- reads

  /** The whole of one run for its page. One that can't be read has a single answer, with what is left to say of it. */
  wholeRun<T>(
    this: OrchestratorRuntime,
    sqlite: DatabaseSync,
    id: string,
    planner: RunHead['planner'],
    read: () => T,
  ): T {
    const head = requireHead(sqlite, id, planner)
    if (!isUnreadable(head)) {
      const done = readApart(read)
      if (done.ok) return done.value
      if (done.error instanceof HttpError) throw done.error
      this.troubles.tell(named(id), done.error)
    }
    throw new HttpError(409, 'run_unreadable', SAID, { run: this.shownRun(sqlite, head) })
  },

  /** Checked here, where only this run answers for it: the stream would refuse the events of every run. */
  readSummary(this: OrchestratorRuntime, sqlite: DatabaseSync, head: RunHead): RunSummary {
    const o = OrchRowSchema.parse(head)
    const { fence, codingFacts } = this.options
    return o.planner === 'lead'
      ? OrchestrationSummarySchema.parse(summaryOf(sqlite, o))
      : WorkflowRunSummarySchema.parse(workflowSummaryOf(sqlite, o, fence.journal, codingFacts))
  },

  /** What the lists show of a run: all of it, or what is left to say when it can't be read. */
  shownRun(this: OrchestratorRuntime, sqlite: DatabaseSync, head: RunHead): RunSummary {
    if (!isUnreadable(head)) {
      const read = readApart(() => this.readSummary(sqlite, head))
      if (read.ok) return read.value
      this.troubles.tell(named(head.id), read.error)
    }
    const plain = head.planner === 'lead' ? plainLeadSummary : plainWorkflowSummary
    return plain(sqlite, head)
  },

  /** Every run of one kind, the newest first. */
  shownRuns<T extends RunSummary>(
    this: OrchestratorRuntime,
    sqlite: DatabaseSync,
    planner: RunHead['planner'],
  ): T[] {
    const nameOf = ({ id }: RunHead) => `What is shown of ${named(id)}`
    const one = (head: RunHead) => [this.shownRun(sqlite, head) as T]
    return eachRow(runHeads(sqlite, planner), nameOf, one, this.troubles)
  },

  // -------------------------------------------------------------------------------------------- the person's answers

  /** Why a decision about a run failed: one that can't be read says so. Try again and Stop never come here. */
  undecided(this: OrchestratorRuntime, id: string, error: unknown): unknown {
    if (!cantBeRead(error)) return error
    this.troubles.tell(named(id), error)
    return new HttpError(409, 'run_unreadable', SAID)
  },

  // ------------------------------------------------------------------------------------------------------- passes

  /**
   * Every run that may start something. A run that can't be read leaves the counts as they are stored: what it had counted
   * for itself is taken back with it.
   */
  admitEach(
    this: OrchestratorRuntime,
    ctx: Ctx,
    ids: readonly string[],
    admit: (o: OrchRow, counts: ReturnType<typeof activeStepCounts>) => void,
  ): void {
    let counts = activeStepCounts(ctx.sqlite)
    for (const id of ids)
      if (!this.eachRun(ctx, id, () => admit(requireOrch(ctx.sqlite, id), counts)))
        counts = activeStepCounts(ctx.sqlite)
  },

  /** What was to be sent belongs to a run that can't be read. False: nothing is sent, and the others go on. */
  async sendUnreadable(
    this: OrchestratorRuntime,
    attemptId: string,
    error: unknown,
    began?: { runId: string | null },
  ): Promise<void> {
    await this.mutate((ctx) => {
      const row = ctx.sqlite
        .prepare('SELECT orchestration_id AS id FROM orc_attempts WHERE id = ?')
        .get(attemptId) as { id: string } | undefined
      if (!row) return
      if (began) keepSends(ctx, { attempt: attemptId, began: began.runId })
      this.cantRead(ctx, row.id, error)
      touch(ctx, row.id)
    })
  },
}

export type UnreadableMethods = typeof unreadableMethods
