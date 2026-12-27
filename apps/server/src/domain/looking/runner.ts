import type { ScoreDb } from '../../db/index.ts'
import { Troubles } from '../../db/row-by-row.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import type { ScoreEngine } from '../../engines/registry.ts'
import type { LookAsk, LookEnd } from '../../runtimes/score/looking/run.ts'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { outsideReached } from '../connector-sign-in/strangers.ts'
import { homeChanged, mainAgent } from '../main-agent/main.ts'
import { getScoreAgent } from '../score-agents/store.ts'
import { teamPausedAt } from '../team-pause.ts'
import { dayDue, setOpening, sinceLast, storeBrief } from './briefs.ts'
import { calendarCall, calendarOf, meetingsIn } from './calendar.ts'
import { factsNow, type BriefFacts } from './facts.ts'
import { beginLook, endCutLooks, endLook, limitReached, mayLook, type LookKind } from './looks.ts'
import { OPENING_SYSTEM, openingInput, openingOf } from './opening.ts'
import type { BriefPhone } from './phone.ts'
import { lookInput, lookSystem } from './prompt.ts'
import { lookingOfMain, pullBriefBack, setNextLook, type Looking } from './settings.ts'
import { keepRoom } from './spend.ts'
import { endOld, openSuggestions, storeSuggestions } from './suggestions.ts'
import { lookNow } from './times.ts'
import { SUGGESTIONS_MOST } from '@score/contract'

// Looking around and the morning brief in the running server (RT.U5-1, step C). It has no clock: the timer of what repeats
// asks it, twice a minute. All it decides is read from the database each time, so a restart changes nothing.

/** The brief doesn't wait longer for a calendar. */
const CALENDAR_MS = 20_000

export interface LookingRunner {
  /** One look at what is due. What it starts goes on by itself. */
  tick(this: void): Promise<void>
  /** Fake mode and tests: at once, whatever the time. */
  now(this: void, what: 'look' | 'brief'): Promise<void>
  /** Ends what an agent reads just now: it is about to be removed. */
  release(this: void, agentId: string): Promise<void>
  /** Nothing of it is under way. */
  idle(this: void): Promise<void>
  close(this: void): Promise<void>
}

export interface LookingDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  engine: Pick<ScoreEngine, 'look' | 'hasPlace' | 'stopRun'>
  clock: () => number
  /** Why Score holds all agent work, or null. */
  hold: () => string | null
  phone: BriefPhone
  onError(this: void, error: unknown): void
  calendarMs?: number
}

export function createLooking(deps: LookingDeps): LookingRunner {
  const { db, ingest, engine, clock, hold, phone, onError, calendarMs = CALENDAR_MS } = deps
  const troubles = new Troubles(onError)
  const running = new Map<string, { agentId: string; kind: LookKind }>()
  const under = new Set<Promise<unknown>>()
  let making: string | null = null
  let closed = false
  const at = () => new Date(clock()).toISOString()

  const write = (apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[]) =>
    ingest.submit({
      source: 'looking',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })
  const go = (work: Promise<unknown>) => {
    const done = work.catch(onError).finally(() => under.delete(done))
    under.add(done)
  }

  /** One turn that nobody watches, of whichever kind, with what all of them have in common. */
  const turn = (
    main: Looking,
    kind: LookKind,
    ask: Pick<LookAsk, 'model' | 'system' | 'call'> & {
      sources: readonly string[]
      begun(sqlite: DatabaseSync, jobId: string, now: string): string | null
      ended(sqlite: DatabaseSync, end: LookEnd, now: string): void
    },
  ): Promise<boolean> => {
    const { agentId } = main
    const roomId = db.read((sqlite) => mainAgent(sqlite)?.roomId)
    if (!roomId || !engine.look) return Promise.resolve(false)
    return engine.look({
      ...{ agentId, roomId, model: ask.model, system: ask.system },
      ...(ask.call ? { call: ask.call } : {}),
      begin(sqlite, { runId, jobId }, now) {
        const may = mayLook(sqlite, { agentId, kind })
        if (closed || !may) return null
        const input = ask.begun(sqlite, jobId, now)
        const limit = may.look
        if (
          input === null ||
          !beginLook(sqlite, { runId, agentId, kind, sources: ask.sources }, limit, now)
        )
          // prettier-ignore
          return null
        running.set(runId, { agentId, kind })
        return input
      },
      mayCall(sqlite, { runId, mostUsd }, now) {
        const may = mayLook(sqlite, { agentId, kind })
        // Its price isn't known any more: the page says so.
        if (!may || mostUsd === null) return 'stopped'
        const { usdPerDay, timezone } = may.look
        return keepRoom(sqlite, { runId, mostUsd, usdPerDay, timezone }, now) ? 'go' : 'limit'
      },
      end(sqlite, end, now) {
        running.delete(end.runId)
        // Switched off, paused or somebody else's meanwhile: what it found counts for nothing.
        if (end.outcome === 'done' && mayLook(sqlite, { agentId, kind }))
          ask.ended(sqlite, end, now)
        endLook(sqlite, end.runId, end.outcome, now)
        return [homeChanged(sqlite)]
      },
    })
  }

  const lookAround = (main: Looking) => {
    const { model, sources } = main.look
    if (model === null) return
    let given: ReadonlyMap<string, string> = new Map()
    go(
      turn(main, 'look', {
        ...{ model, sources, system: db.read((sqlite) => lookSystem(sqlite, main.agentId)) },
        begun(sqlite, jobId, now) {
          // Each begins from nothing: what the last one read isn't in it.
          sqlite.prepare("DELETE FROM outside_words WHERE kind = 'job' AND id = ?").run(jobId)
          const input = lookInput(sqlite, main, { jobId, sources }, now)
          given = input.given
          return input.text
        },
        ended(sqlite, { jobId, text, reads }, now) {
          const outside = outsideReached(sqlite, { jobId })
          const { agentId } = main
          storeSuggestions(sqlite, { agentId, text, reads, given, outside }, now)
        },
      }),
    )
  }

  /** Today's meetings, or why they aren't there. */
  const meetings = async (main: Looking, day: string) => {
    const calendar = db.read(calendarOf)
    if (!calendar) return { meetings: [], missing: ['No calendar is connected, so meetings aren’t here.'] } // prettier-ignore
    const { timezone } = main.brief
    const model = main.look.model ?? db.read((sqlite) => getScoreAgent(sqlite, main.agentId)?.model)
    let found: ReturnType<typeof meetingsIn> = null
    let why = `Couldn’t read ${calendar.label}, so meetings aren’t here.`
    if (model) {
      const read = turn(main, 'calendar', {
        ...{ model, system: '', sources: [`mcp:${calendar.id}`] },
        begun: () => '',
        call(facts) {
          const call = calendarCall(facts, calendar.id, day, timezone)
          if (!call)
            why = `${calendar.label} may not be read without asking, so meetings aren’t here.`
          return call
        },
        ended(_, { reads }) {
          const answer = reads.find(({ ok }) => ok)
          found = answer ? meetingsIn(answer.text, day, timezone) : null
        },
      })
      // One that doesn't answer is stopped, which ends the turn.
      const timer = setTimeout(() => stop('calendar'), calendarMs)
      await read.finally(() => clearTimeout(timer))
    }
    return found === null ? { meetings: [], missing: [why] } : { meetings: found, missing: [] }
  }

  const opening = (main: Looking, day: string, facts: BriefFacts): Promise<unknown> => {
    const { on, model } = main.look
    const input = db.read((sqlite) =>
      on && !limitReached(sqlite, main.look, at()) ? openingInput(sqlite, facts) : null,
    )
    if (!model || input === null) return Promise.resolve()
    return turn(main, 'opening', {
      ...{ model, system: OPENING_SYSTEM, sources: [] },
      begun: () => input,
      ended(sqlite, { text }) {
        const said = openingOf(text)
        if (said !== null) setOpening(sqlite, main.agentId, day, said)
      },
    })
  }

  const makeBrief = async (main: Looking, day: string, due: () => boolean) => {
    const today = await meetings(main, day)
    if (closed) return
    let made: BriefFacts | null = null
    await write((sqlite, now) => {
      const still = lookingOfMain(sqlite)
      if (still?.agentId !== main.agentId || !still.brief.on || teamPausedAt(sqlite) !== null)
        return []
      if (!due()) return []
      const { timezone } = still.brief
      const facts = factsNow(sqlite, { since: sinceLast(sqlite, now), timezone, ...today }, now)
      if (!storeBrief(sqlite, still, day, facts, phone, now)) return []
      made = facts
      return [homeChanged(sqlite)]
    })
    if (made) await opening(main, day, made)
  }
  const brief = (main: Looking, day: string, due: () => boolean) => {
    // The calendar takes its time, and the next tick comes meanwhile.
    if (making !== null) return
    making = day
    go(makeBrief(main, day, due).finally(() => (making = null)))
  }

  /** Stops the turns that nothing lets go on: switched off, paused, another main agent. `kind`: that one, whatever it may. */
  const stop = (kind?: LookKind) => {
    for (const [runId, look] of running)
      if (look.kind === kind || !db.read((sqlite) => mayLook(sqlite, look)))
        void engine.stopRun({ agentId: look.agentId, runId }).catch(onError)
  }
  const unlisten = ingest.onCommitted(() => {
    if (running.size > 0) stop()
  })

  return {
    async tick() {
      if (closed) return
      stop()
      const now = at()
      const main = db.tx((sqlite) => {
        endCutLooks(sqlite, now)
        pullBriefBack(sqlite, now)
        return lookingOfMain(sqlite)
      })
      if (!main) return
      if (db.tx((sqlite) => endOld(sqlite, main.agentId, now, troubles)) > 0)
        await write((sqlite) => [homeChanged(sqlite)])
      if (hold() !== null || db.read(teamPausedAt) !== null) return
      const day = db.tx((sqlite) => dayDue(sqlite, main, now))
      if (day !== null)
        brief(main, day, () => {
          const fresh = lookingOfMain(db.sqlite)
          return fresh !== null && dayDue(db.sqlite, fresh, at()) === day
        })
      const { look, nextLookAt, agentId } = main
      if (!look.on || nextLookAt === null) return
      const { start, next } = lookNow(look, nextLookAt, now)
      // No place for it now: the next tick asks again, until its time has passed.
      if (start && !engine.hasPlace(agentId)) return
      if (next !== null) db.tx((sqlite) => setNextLook(sqlite, agentId, next))
      const useful = db.read((sqlite) => !limitReached(sqlite, look, now) && openSuggestions(sqlite, agentId, now).length < SUGGESTIONS_MOST) // prettier-ignore
      if (start && useful) lookAround(main)
    },
    async now(what) {
      const main = db.read(lookingOfMain)
      if (closed || !main) return
      if (what === 'look') lookAround(main)
      else {
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: main.brief.timezone }).format(clock()) // prettier-ignore
        brief(main, day, () => true)
      }
      while (under.size > 0) await Promise.all(under)
    },
    async release(agentId) {
      const ends = [...running].flatMap(([runId, look]) =>
        look.agentId === agentId ? [engine.stopRun({ agentId, runId })] : [],
      )
      await Promise.allSettled(ends)
    },
    async idle() {
      while (under.size > 0) await Promise.all(under)
    },
    async close() {
      closed = true
      unlisten()
      for (const [runId, { agentId }] of running) void engine.stopRun({ agentId, runId }).catch(onError) // prettier-ignore
      while (under.size > 0) await Promise.all(under)
    },
  }
}
