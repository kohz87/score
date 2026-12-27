import { AppStoppedSchema, AppStopRequestSchema } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import { nameOf } from '../../domain/plain-names.ts'
import { isActiveRun, stopOfRun, workOfRun } from '../../domain/work-of-run.ts'
import { HttpError } from '../../errors.ts'
import { noteAct } from '../acts.ts'
import { asked, phoneIn, stillAllowed, type Part, type Still } from './context.ts'
import { screenIn } from './screens.ts'
import { stopShown } from './screens-view.ts'
import { Sends } from './sends.ts'

// Stop under a screen (decision 237): the one work that was shown, by the way in which its task or its reply is stopped anywhere else.
// Whether it still goes on is looked at in the transaction that writes the Stop, so work that has begun since is never ended by it.
// One press is one Stop and one line in Devices, however often it is sent: sent again, it asks the engine once more while the work
// goes on.

const OVER = 'It had finished already.'
const ON_THE_WEB = 'Score can’t stop this from a phone. Stop it on the web.'
/** An engine ends its work a moment after it was told. */
const ENDS_IN_MS = 2000
const LOOK_MS = 50

export const screenStopRoute: Part = (app, deps) => {
  const { db, clock } = deps
  const sends = new Sends(db)

  type Work = NonNullable<ReturnType<typeof stopOfRun>>
  const end = (work: Work, still: Still) =>
    'taskId' in work
      ? deps.actOnTask({ taskId: work.taskId, action: 'stop' }, still)
      : deps.stop(work.roomId, work.messageId, still)
  /**
   * The Stop is written down already, so this is its engine's second chance and nothing else: a whole Stop would also drop what the
   * person wrote since. Only this run is named, so one that has begun meanwhile goes on.
   */
  async function onceMore(agentId: string, runId: string, still: Still): Promise<void> {
    const goesOn = db.read((sqlite) => {
      still(sqlite)
      return isActiveRun(sqlite, agentId, runId)
    })
    if (goesOn) await deps.stopRun({ agentId, runId })
  }

  app.post('/screens/:agentId/stop', async (request) => {
    const { key, run } = asked(AppStopRequestSchema, request.body)
    const agentId = await screenIn(deps, request)
    const phoneId = phoneIn(request).id
    const still = stillAllowed(request)
    const how = (sqlite: DatabaseSync) => {
      if (!isActiveRun(sqlite, agentId, run)) throw new HttpError(409, 'over', OVER)
      const found = stopShown(sqlite, agentId, run)
      if (!found) throw new HttpError(409, 'changed', ON_THE_WEB)
      return found
    }
    const { again } = await sends.once(
      { phoneId, key, body: { agentId, run } },
      async (_id, keep) => {
        const work = db.read(how)
        const inIt = (sqlite: DatabaseSync) => {
          const phone = still(sqlite)
          if (JSON.stringify(how(sqlite)) !== JSON.stringify(work))
            throw new HttpError(409, 'changed', 'This changed since you read it. Look at it again.')
          const now = new Date(clock()).toISOString()
          keep(sqlite, run, now)
          const { title } = workOfRun(sqlite, run)
          const agent = { id: agentId, name: nameOf(sqlite, agentId) }
          noteAct(sqlite, phone, { act: 'stop', agent, detail: title }, now)
          return phone
        }
        // Written down first. When its engine doesn't take it, this says so, and the same press sent again asks the engine anew.
        await end(work, inIt)
        return { id: run }
      },
    )
    const goesOn = () => db.read((sqlite) => isActiveRun(sqlite, agentId, run))
    if (again)
      await onceMore(agentId, run, still).catch((error: unknown) => {
        if (goesOn()) throw error
      })
    for (const until = Date.now() + ENDS_IN_MS; goesOn() && Date.now() < until;) await wait(LOOK_MS)
    return AppStoppedSchema.parse({ state: goesOn() ? 'stopping' : 'stopped' })
  })
}
