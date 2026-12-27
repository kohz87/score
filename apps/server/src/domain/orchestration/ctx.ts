import type { DatabaseSync } from 'node:sqlite'
import { ZodError } from 'zod'
import { writeApart, type Apart } from '../../db/row-by-row.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import type { ExecutionJournal } from './journal.ts'

/** What one executor transaction carries: the connection, the time, the runs it touched and the events it produced. */
export interface Ctx {
  sqlite: DatabaseSync
  now: string
  journal: ExecutionJournal
  touched: Set<string>
  events: DomainEventDraft[]
  /** Set when a journal write failed inside the transaction: the caller fences after the commit. */
  journalFailure?: string
  /** A line of one run that the journal can't take, for what is stored of that run. The journal itself is sound. */
  journalRefused?: unknown
  /** What the work of one run wants in the journal: written only once nothing can take that work back any more. */
  held?: (() => void)[]
}

export const touch = (ctx: Ctx, orchId: string): void => {
  ctx.touched.add(orchId)
}

/** Appends to the journal; a failure is recorded on the context (and the run fenced) instead of aborting a Stop. */
export function journalSoft(ctx: Ctx, write: () => void): void {
  if (ctx.held) {
    ctx.held.push(write)
    return
  }
  try {
    write()
  } catch (error) {
    if (error instanceof ZodError) ctx.journalRefused = error
    else ctx.journalFailure = error instanceof Error ? error.message : String(error)
  }
}

/** The journal itself couldn't be read or written. With the errors of the machine it is all that may fence every run. */
export class JournalError extends Error {}

/** Asks the journal where nothing may happen without its answer: whatever fails in there is named, for the caller to fence. */
export function journalHard<T>(work: () => T): T {
  try {
    return work()
  } catch (error) {
    // Its line was refused for what this run wanted in it; the journal is as it was.
    if (error instanceof ZodError) throw error
    throw new JournalError(error instanceof Error ? error.message : String(error), { cause: error })
  }
}

/**
 * The work of one run inside the transaction of all. When that run can't be read, everything the work did is taken back: its
 * rows, its events and what it wanted in the journal, which would otherwise name a change that the database never had.
 */
export function runApart<T>(ctx: Ctx, work: () => T): Apart<T> {
  const { held } = ctx
  const [touched, events] = [[...ctx.touched], ctx.events.length]
  const mine: (() => void)[] = []
  ctx.held = mine
  const done = writeApart(ctx.sqlite, work)
  if (held) ctx.held = held
  else delete ctx.held
  if (done.ok) for (const write of mine) journalSoft(ctx, write)
  else {
    ctx.events.length = events
    ctx.touched.clear()
    for (const id of touched) ctx.touched.add(id)
  }
  return done
}
