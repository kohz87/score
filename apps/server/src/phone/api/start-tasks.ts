import { AppStartedSchema, AppStartRequestSchema, type AppStarted } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { readProjectedTask } from '../../domain/tasks.ts'
import { HttpError } from '../../errors.ts'
import { startSigned } from '../proofs.ts'
import { asked, phoneIn, stillAllowed, type AppApiDeps, type Part } from './context.ts'
import { startCard } from './start-card.ts'

// Start from the phone (decision 230): the finger says yes to the cards that are ticked, word for word as they stood on the screen.
// Each is made again in the transaction that starts it, so a text that changed since starts nothing.

type Answer = Pick<AppStarted['tasks'][number], 'state' | 'message'>
/** Says why this one wasn't started; the others go on. */
class NotStarted extends Error {
  readonly answer: Answer
  constructor(state: Answer['state'], message: string) {
    super(message)
    this.answer = { state, message }
  }
}
const CHANGED = 'This task was changed since you read it. Read it again.'
const MOVED_ON = 'It doesn’t wait for a Start any more.'

/** Throws when the card isn't the one that was signed. */
function assertAsSigned(
  sqlite: DatabaseSync,
  { id, digest }: { id: string; digest: string },
  deps: Pick<AppApiDeps, 'openingFor' | 'showsAll'>,
): void {
  const task = readProjectedTask(sqlite, id)
  const card = task && startCard(sqlite, task, true, deps)
  if (!card) throw new NotStarted('moved_on', MOVED_ON)
  if (card.onlyInScore !== null) throw new NotStarted('refused', card.onlyInScore)
  if (card.digest !== digest) throw new NotStarted('changed', CHANGED)
}

export const startRoute: Part = (app, deps) => {
  app.post('/tasks/start', async (request) => {
    const { tasks, now, signature } = asked(AppStartRequestSchema, request.body)
    const { id: phoneId, approvalKey } = phoneIn(request)
    const still = stillAllowed(request)
    // The key is the one that the phone had when it was linked; whether it is linked still is asked at each task.
    if (!approvalKey || !startSigned(approvalKey, { phoneId, now, tasks }, signature))
      throw new HttpError(403, 'not_signed', 'Score couldn’t check your fingerprint, so nothing was started.') // prettier-ignore

    async function begin(one: (typeof tasks)[number]): Promise<Answer> {
      const task = deps.db.read((sqlite) => readProjectedTask(sqlite, one.id))
      const action = task?.need?.kind === 'late' ? 'unblock' : now ? 'start_now' : 'start'
      try {
        await deps.actOnTask({ taskId: one.id, action, seen: task?.updatedAt }, (sqlite) => {
          still(sqlite)
          assertAsSigned(sqlite, one, deps)
        })
        return { state: 'started', message: null }
      } catch (error) {
        if (error instanceof NotStarted) return error.answer
        // Its agent is gone or paused, or somebody was faster. Without a link nothing more is done at all.
        if (error instanceof HttpError && error.status < 500 && error.status !== 401)
          return { state: 'refused', message: error.message }
        throw error
      }
    }
    const done: AppStarted['tasks'] = []
    for (const one of tasks) done.push({ id: one.id, ...(await begin(one)) })
    return AppStartedSchema.parse({ tasks: done })
  })
}
