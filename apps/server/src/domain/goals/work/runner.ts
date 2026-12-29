import { randomUUID } from 'node:crypto'
import type { LongWork } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../../db/index.ts'
import { HttpError } from '../../../errors.ts'
import type { DomainEventDraft, Ingest } from '../../../hub/ingest.ts'
import { withKeyedLock } from '../../../keyed-lock.ts'
import { countRestart, pauseGoal, setGoalCopy, tickLine } from '../door.ts'
import type { GoalRunner, GoalServices } from '../seam.ts'
import { agentsOf, copyOf } from '../orders.ts'
import { findGoal, goalEvent, isOpenPart, newestOrders, ordersInForce, partsOfRound, updateGoal, type GoalRow } from '../store.ts' // prettier-ignore
import { appStuck, appWorks } from './app-failures.ts'
import { ownParts } from './own-parts.ts'
import type { GoalPlace, SavedPlace, WorkChat } from './place.ts'
import { createReady } from './ready.ts'
import { readStep, withoutAgent } from './read-step.ts'
import { roomForGoal, sayGoal } from './room.ts'
import { cutRound, nextRound, roundIsLate, roundIsOpen, roundOver } from './round-end.ts'
import { isReset } from './limit.ts'
import { broughtBefore, goalOfReplaced, noteChange, noteFiles, noteLimit, openStep, placeMade, placeOfWork, runOfStep, stepHalted, stepRead, workOfGoal, type StepRow, type WorkRow } from './store.ts' // prettier-ignore
import { giveTurn, haltStep, sayInChat } from './turns.ts'
import { short } from './words.ts'

// What works on goals (decision 241). It keeps nothing in memory that a restart may not lose: each pass reads where the goal stands,
// does the one thing that comes next, and writes it only when the goal is still as it was read. What it waits for calls it again.

const LOOK_MS = 15_000

export interface RunnerDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit' | 'onCommitted'>
  place: GoalPlace
  services(): GoalServices
  /** Ends a run of an agent. */
  stop(run: { agentId: string; runId: string }): Promise<unknown>
  /** Starts the turns that wait. */
  kick(this: void): void
  workOf(this: void, runId: string): LongWork | null
  /** Whether enough memory is free for an app, and enough of the disk where this copy is. */
  hasRoom(this: void, copy: string | null): Promise<boolean>
  clock(): number
  onError(this: void, error: unknown): void
}
export interface RunningGoals extends GoalRunner {
  /** Once every goal waits for something else. */
  idle(): Promise<void>
  close(): Promise<void>
}

export function createGoalRunner(deps: RunnerDeps): RunningGoals {
  const { db, ingest, place, services, onError, kick } = deps
  const now = () => new Date(deps.clock()).toISOString()
  /** A pass was asked for; one that runs takes all that were asked until its last look. */
  const wanted = new Set<string>()
  const passes = new Set<Promise<void>>()
  /** What Score itself runs for a goal right now. */
  const commands = new Map<string, AbortController>()
  let closed = false

  /** `apply` only while the goal is in one of these states. */
  const write = (
    goalId: string,
    states: readonly GoalRow['state'][],
    apply: (sqlite: DatabaseSync, now: string, goal: GoalRow) => DomainEventDraft[],
  ) =>
    ingest.submit({
      source: 'goals',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        const goal = findGoal(sqlite, goalId)
        return goal && states.includes(goal.state) ? apply(sqlite, now, goal) : []
      },
    })
  const pause = (goalId: string, error: unknown) => {
    const said = error instanceof HttpError
    if (!said) onError(error)
    const note = said
      ? short(error.message, 500)
      : 'Something went wrong in Score. Its log says more.'
    return write(goalId, ['waiting', 'running'], (sqlite, now) => pauseGoal(sqlite, goalId, { reason: 'problem', note }, now)) // prettier-ignore
  }
  const ready = createReady({
    ...{ db, place, services, onError, clock: () => deps.clock() },
    write: (goalId, apply) => write(goalId, ['waiting', 'running'], apply),
  })
  /** What Score itself does for a goal, until `halt` ends it. False: it was ended. */
  async function itself(goalId: string, work: (signal: AbortSignal) => Promise<boolean | void>) {
    const ending = new AbortController()
    commands.set(goalId, ending)
    try {
      return (await work(ending.signal)) !== false && !ending.signal.aborted && !closed
    } finally {
      commands.delete(goalId)
    }
  }
  const chatOf = (work: WorkRow, goal: GoalRow): WorkChat =>
    db.read((sqlite) => ({
      jobId: work.job_id,
      agentId: ordersInForce(sqlite, goal).orders.starts,
    }))
  const save = (goal: GoalRow, work: WorkRow, message: string | null) =>
    place.save(chatOf(work, goal), placeOfWork(work), message)

  async function halt(goalId: string): Promise<void> {
    commands.get(goalId)?.abort()
    const run = db.tx((sqlite) => haltStep(sqlite, goalId))
    if (run) await deps.stop(run)
  }

  /** One thing. False: there is nothing to do until something else happens. */
  async function step(goalId: string): Promise<boolean> {
    const seen = db.read((sqlite) => {
      const goal = findGoal(sqlite, goalId)
      return goal && { goal, work: workOfGoal(sqlite, goalId), open: openStep(sqlite, goalId) }
    })
    if (!seen || seen.goal.state === 'filling') return false
    const { goal, work, open } = seen
    if (goal.state === 'ended') return putAway(goal, work, open)
    // Started while a draft was still being written.
    if (open?.part_id === null) return putAside(goalId, open)
    if (goal.state === 'paused') {
      await halt(goalId)
      return false
    }
    const stuck = db.read((sqlite) => appStuck(sqlite, goalId))
    if (stuck !== null) {
      await write(goalId, ['waiting', 'running'], (sqlite, now) => {
        appWorks(sqlite, goalId)
        return pauseGoal(sqlite, goalId, { reason: 'brake', note: stuck }, now)
      })
      return true
    }
    if (!work) {
      await write(goalId, ['waiting'], (sqlite, now, fresh) => {
        const { room, events } = roomForGoal(sqlite, fresh, now)
        return [...events, ...sayGoal(sqlite, fresh, room, now).events]
      })
      return true
    }
    if (work.made === 0) {
      const { orders } = db.read((sqlite) => newestOrders(sqlite, goalId))
      const before = db.read((sqlite) => broughtBefore(sqlite, goal))
      const made = await place.make(
        { jobId: work.job_id, agentId: orders.starts },
        orders.bring ?? [],
        { withKeys: orders.bringWithKeys ?? [], before },
      )
      db.tx((sqlite) => {
        const { root: copy, branch } = made
        if (copy !== null && branch !== null) setGoalCopy(sqlite, goalId, { branch, copy }, now())
        placeMade(sqlite, goalId, made)
      })
      await ingest.submit({
        ...{ source: 'goals', identity: randomUUID() },
        apply({ sqlite }) {
          const old = goalOfReplaced(sqlite, goal)
          return old ? [goalEvent(old)] : []
        },
      })
      return true
    }
    if (work.packages === null) {
      await itself(goalId, (signal) => ready.packages(goal, work, signal))
      return true
    }
    // The turn that was stopped is still ending. Its end calls again.
    if (goal.state === 'waiting' && open?.state === 'going') {
      await halt(goalId)
      return db.read((sqlite) => openStep(sqlite, goalId)?.state) !== 'going'
    }
    if (goal.state === 'waiting' || (!open && !roundOpen(goal))) {
      if (goal.round === 0 && !(await getReady(goal, work))) return true
      const { tree } = await save(goal, work, null)
      await write(goalId, [goal.state], (sqlite, now) => nextRound(sqlite, goalId, { tree, services: services() }, now)) // prettier-ignore
      return true
    }
    if (!open) return endRound(goal, work)
    const late = db.read((sqlite) => roundIsLate(sqlite, goal, now()))
    // Whoever has it left the room: it is taken from them, and whoever gave it goes on.
    const isGone = goal.gone.some(({ agentId }) => agentId === open.agent_id)
    if (open.state === 'going') {
      if (late || isGone) await halt(goalId)
      return (late || isGone) && db.read((sqlite) => openStep(sqlite, goalId)?.state) === 'next'
    }
    // The same step is given again, so no round is counted for it.
    if (open.state === 'next' && !late && !isGone && work.wait_until !== null) {
      const isShort = work.wait_is_short === 1
      const wants =
        isShort || db.read((sqlite) => newestOrders(sqlite, goalId).orders.goOnAfterReset)
      if (wants && !isReset(work.wait_until, now())) return false
      if (isShort && work.wait_memory !== null && !(await deps.hasRoom(work.root))) return false
      if (!wants) {
        await write(goalId, ['running'], (sqlite, now) => pauseGoal(sqlite, goalId, { reason: 'limit', note: null }, now)) // prettier-ignore
        return true
      }
    }
    const saved = await save(goal, work, null)
    db.tx((sqlite) => noteFiles(sqlite, goalId, saved))
    await write(goalId, ['running'], (sqlite, now, fresh) => {
      const still = openStep(sqlite, goalId)
      if (still?.n !== open.n || still.state !== open.state) return []
      const { tree, commit: head, trouble = null, isGrave = false } = saved
      if (late) {
        if (open.state === 'ended' && open.tree !== tree && open.part_id !== null)
          noteChange(sqlite, fresh, open.part_id, tree, now)
        return cutRound(sqlite, goalId, now)
      }
      if (open.state === 'next') {
        noteLimit(sqlite, goalId, null)
        const known = agentsOf(sqlite, goalId)
        const part = partsOfRound(sqlite, goalId, fresh.round).find(
          ({ id }) => id === still.part_id,
        )
        if (part && isOpenPart(part) && !known.some(({ agentId }) => agentId === still.agent_id))
          return withoutAgent(sqlite, fresh, still, part, known, now)
        return giveTurn(sqlite, goalId, { tree, head }, now)
      }
      const why = open.turn_id === null ? null : (runOfStep(sqlite, open.turn_id)?.why ?? null)
      return readStep(sqlite, goalId, { step: still, tree, head, trouble, isGrave, why }, now)
    })
    if (open.state === 'next') kick()
    return true
  }
  const roundOpen = (goal: GoalRow) => db.read((sqlite) => roundIsOpen(sqlite, goal))

  const getReady = (goal: GoalRow, work: WorkRow) =>
    itself(goal.id, (signal) => ready.prepare(goal, work, chatOf(work, goal), signal))
  /** What prepares the copy if its packages are others now, the commit, Score's own commands on exactly that, then what follows. */
  async function endRound(goal: GoalRow, work: WorkRow): Promise<boolean> {
    const { id } = goal
    if (!(await getReady(goal, work))) return false
    const saved = await save(goal, work, `Round ${goal.round} of a goal in Score`)
    db.tx((sqlite) => noteFiles(sqlite, id, saved))
    await write(id, ['running'], (sqlite, now, fresh) => {
      if (fresh.commit_id !== saved.tree) updateGoal(sqlite, id, { commit_id: saved.tree }, now)
      return []
    })
    if (saved.isGrave) {
      const note = `${saved.trouble} Take it out of them, end the goal or start clean.`
      await write(id, ['running'], (sqlite, now) => pauseGoal(sqlite, id, { reason: 'problem', note }, now)) // prettier-ignore
      return true
    }
    if (!(await runCommands(goal, work, saved))) return false
    await write(id, ['running'], (sqlite, now, fresh) => {
      if (fresh.round !== goal.round || !roundIsOpen(sqlite, fresh)) return []
      return [...roundOver(sqlite, id, saved, now), ...sayInChat(sqlite, fresh, fresh.round, now)]
    })
    return true
  }
  /** False: the goal was stopped meanwhile. */
  async function runCommands(goal: GoalRow, work: WorkRow, saved: SavedPlace): Promise<boolean> {
    const lines = db
      .read((sqlite) => ordersInForce(sqlite, goal).orders.doneWhen)
      .filter(({ kind }) => kind === 'command')
    return itself(goal.id, async (signal) => {
      for (const { id: lineId, words } of lines) {
        const runs = db.read((sqlite) => findGoal(sqlite, goal.id)?.state === 'running')
        if (!runs || closed || signal.aborted) return false
        const chat = chatOf(work, goal)
        // Read again before each: the person may have taken it off the list while the goal worked.
        const listed = db.read((sqlite) =>
          services().commands?.(sqlite, chat.agentId, goal.job_id, copyOf(sqlite, goal)),
        )
        const found = listed?.includes(words)
          ? await place.run(chat, placeOfWork(work), words, signal)
          : { met: false, note: 'It isn’t on the list of this project any more.' }
        // Stopped halfway, it says nothing of the files.
        if (signal.aborted) return false
        // A command that changes files was not run on what was committed.
        const same = !found.met || (await save(goal, work, null)).tree === saved.tree
        const met = found.met && same
        const note = same ? short(found.note) || null : 'The files were changed while it ran, so it doesn’t count.' // prettier-ignore
        await write(goal.id, ['running'], (sqlite, now) => tickLine(sqlite, goal.id, { lineId, by: null, met, commit: saved.tree, note }, now).events) // prettier-ignore
      }
      return true
    })
  }

  /** A step whose end nobody waits for. */
  async function putAside(goalId: string, open: StepRow): Promise<boolean> {
    if (open.state === 'going') {
      await halt(goalId)
      return db.read((sqlite) => openStep(sqlite, goalId)?.state) !== 'going'
    }
    db.tx((sqlite) => stepRead(sqlite, open.n))
    return true
  }

  /** It is over: what is at work ends, the files are committed once more, and the chat is told. */
  async function putAway(goal: GoalRow, work: WorkRow | null, open: StepRow | null) {
    if (open) return putAside(goal.id, open)
    if (!work || work.closed === 1) return false
    if (work.made === 1) {
      const saved = await save(goal, work, 'The end of a goal in Score').catch((error: unknown) => {
        onError(error)
        // What it had is still in the copy.
        return null
      })
      if (saved) db.tx((sqlite) => noteFiles(sqlite, goal.id, saved))
    }
    await write(goal.id, ['ended'], (sqlite, now, fresh) => {
      const { changes } = sqlite
        .prepare('UPDATE goal_work SET closed = 1 WHERE goal_id = ? AND closed = 0')
        .run(goal.id)
      return changes ? sayInChat(sqlite, fresh, null, now) : []
    })
    return false
  }

  function look(goalId: string): void {
    if (closed || wanted.has(goalId)) return
    wanted.add(goalId)
    const pass = withKeyedLock(`goal:${goalId}`, async () => {
      do wanted.delete(goalId)
      while (!closed && (await step(goalId)))
    })
      .catch((error: unknown) => (closed ? undefined : pause(goalId, error)))
      .then(() => undefined, onError)
      .finally(() => passes.delete(pass))
    passes.add(pass)
  }

  // What an earlier server left at work was cut off with it. Before anything can start.
  const restarted = ingest
    .submit({
      source: 'goals',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        sqlite.exec('UPDATE goal_work SET doing = NULL WHERE doing IS NOT NULL')
        // A draft that nobody waits for any more.
        sqlite.exec(
          "UPDATE goal_steps SET state = 'read' WHERE part_id IS NULL AND state != 'read'",
        )
        // Of a goal that stood paused already: what was cut off is given again, and nobody is to blame for it.
        sqlite.exec(
          "UPDATE goal_steps SET halted = 1 WHERE state = 'going' OR (state = 'ended' AND status = 'interrupted')",
        )
        const open = sqlite
          .prepare("SELECT id FROM goals WHERE state IN ('waiting', 'running')")
          .all()
        return open.flatMap(({ id }) => {
          const open = openStep(sqlite, String(id))
          // Nothing of it was cut off: it waits for a plan's limit.
          if (open?.state === 'next' && workOfGoal(sqlite, String(id))?.wait_until != null)
            return []
          if (open?.state === 'going' || open?.state === 'ended') {
            stepHalted(sqlite, open.n)
            if (open.part_id !== null) countRestart(sqlite, open.part_id)
          }
          return pauseGoal(sqlite, String(id), { reason: 'restart', note: null }, now)
        })
      },
    })
    .then(() => {
      const left = db.read(
        (sqlite) =>
        sqlite
          .prepare("SELECT g.id FROM goals g JOIN goal_work w ON w.goal_id = g.id WHERE (g.state = 'ended' AND w.closed = 0) OR w.wait_until IS NOT NULL AND g.state = 'running'")
          .all(), // prettier-ignore
      )
      for (const { id } of left) look(String(id))
    })
    .catch(onError)

  const own = ownParts({ db, ingest, workOf: deps.workOf, onError })
  const quiet = ingest.onCommitted((events) => {
    for (const event of events)
      if (event.type === 'goal.changed') look(event.data.id)
      else if (event.type === 'long-work.changed') own(event.data.runId)
  })
  // For the end of a time, and for whatever was missed.
  const timer = setInterval(() => {
    const open = db.read((sqlite) =>
      sqlite.prepare("SELECT id FROM goals WHERE state IN ('waiting', 'running')").all(),
    )
    for (const { id } of open) look(String(id))
  }, LOOK_MS)
  timer.unref()

  return {
    wake: look,
    halt(goalId) {
      halt(goalId).catch(onError)
      look(goalId)
    },
    async idle() {
      await restarted
      while (passes.size > 0) await Promise.all(passes)
    },
    async close() {
      closed = true
      quiet()
      clearInterval(timer)
      for (const running of commands.values()) running.abort()
      await restarted
      while (passes.size > 0) await Promise.all(passes)
    },
  }
}
