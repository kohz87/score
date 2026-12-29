import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { createHash } from 'node:crypto'
import type { GoalDoing } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../../db/index.ts'
import { copyOf } from '../orders.ts'
import type { GoalServices } from '../seam.ts'
import { goalEvent, type GoalRow } from '../store.ts'
import type { GoalPlace, WorkChat } from './place.ts'
import { noteDoing, notePackages, notePrepared, placeOfWork, type WorkRow } from './store.ts'
import { short } from './words.ts'

// What Score does so that an agent can work in a goal's copy (decision 253): the installed packages come along once, and the
// person's commands prepare it, at the start and whenever its lock files are others. Neither failing ends or pauses the goal: the
// person and the agent are told.

const TELL_MS = 1000
/** Of each command that prepares a copy. */
const PREPARE_MINUTES = 15
const AGAIN_ONLY = 'Score doesn’t run it again for this goal unless you change the list.'
const digest = (of: unknown) => createHash('sha256').update(JSON.stringify(of)).digest('hex')

export interface ReadyDeps {
  db: ScoreDb
  place: Pick<GoalPlace, 'packages' | 'locks' | 'run'>
  services(this: void): GoalServices
  /** Only while the goal is at work. */
  write(
    this: void,
    goalId: string,
    apply: (sqlite: DatabaseSync, now: string, goal: GoalRow) => DomainEventDraft[],
  ): Promise<unknown>
  clock(this: void): number
  onError(this: void, error: unknown): void
}

/** `signal` ends each of them, and then nothing is kept of it: it is done again when the goal goes on. */
export function createReady({ db, place, services, write, clock, onError }: ReadyDeps) {
  const tell = (goalId: string, doing: GoalDoing) =>
    write(goalId, (sqlite, _now, goal) => {
      noteDoing(sqlite, goalId, doing)
      return [goalEvent(goal)]
    })
  const over = (goalId: string) => db.tx((sqlite) => void noteDoing(sqlite, goalId, null))

  async function bring(goal: GoalRow, work: WorkRow, signal: AbortSignal): Promise<string> {
    if (!place.packages) return ''
    await tell(goal.id, { kind: 'packages', done: 0, total: 0 })
    let told = 0
    const progress = (done: number, total: number) => {
      if (clock() - told < TELL_MS) return
      told = clock()
      db.tx((sqlite) => void noteDoing(sqlite, goal.id, { kind: 'packages', done, total }))
    }
    try {
      return (await place.packages(placeOfWork(work), { signal, progress })) ?? ''
    } catch (error) {
      if (!signal.aborted) onError(error)
      return 'No installed packages: Score couldn’t copy them. Its log says more.'
    }
  }

  return {
    async packages(goal: GoalRow, work: WorkRow, signal: AbortSignal): Promise<void> {
      try {
        const said = await bring(goal, work, signal)
        if (!signal.aborted) db.tx((sqlite) => void notePackages(sqlite, goal.id, said))
      } finally {
        over(goal.id)
      }
    },
    async prepare(
      goal: GoalRow,
      work: WorkRow,
      chat: WorkChat,
      signal: AbortSignal,
    ): Promise<void> {
      const at = placeOfWork(work)
      const listed = () =>
        db.read((sqlite) =>
          services().prepare?.(sqlite, chat.agentId, goal.job_id, copyOf(sqlite, goal)),
        ) ?? []
      const commands = listed()
      const stateNow = async () =>
        commands.length === 0 ? '' : digest([(await place.locks?.(at)) ?? '', commands])
      // Without the lock files: one that took too long isn't run again for another of them either.
      const lateState = `late ${digest(commands)}`
      if (commands.length > 0 && [lateState, await stateNow()].includes(work.prepared)) return
      let isLate = false
      let failed: string | null = null
      try {
        for (const command of commands) {
          // Read again before each: the person may have taken it off the list.
          if (signal.aborted) return
          if (!listed().includes(command)) continue
          await tell(goal.id, { kind: 'prepare', command })
          const { met, note, late = false } = await place.run(chat, at, command, signal, PREPARE_MINUTES) // prettier-ignore
          if (signal.aborted) return
          if (met) continue
          isLate = late
          failed = `“${command}”, which prepares the copy, failed: ${short(note) || 'no reason was given.'}${late ? ` ${AGAIN_ONLY}` : ''}`
          break
        }
        // One of them may have written a lock file itself.
        const state = isLate ? lateState : failed === null ? await stateNow() : ''
        db.tx((sqlite) => void notePrepared(sqlite, goal.id, { state, failed }))
      } finally {
        over(goal.id)
      }
    },
  }
}
