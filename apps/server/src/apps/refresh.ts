import type { DatabaseSync } from 'node:sqlite'
import { APP_REFRESH_EVERY_MS, type AppRefreshResponse } from '@score/contract'
import { fireJob, isRunning, isUnfinished, STILL_RUNNING, whyFailed, type Run } from '../domain/repeating/fire.ts' // prettier-ignore
import { claimFire, noteStart, openFires, RESTARTED, STOPPED } from '../domain/repeating/rows.ts'
import {
  bringBack,
  createRepeating,
  getJob,
  patchRepeating,
  putAway,
  removeRepeating,
} from '../domain/repeating/store.ts'
import { whyNotNow } from '../domain/repeating/work.ts'
import { recipeSchedule, scheduledAgents } from '../domain/recipe-schedules.ts'
import { teamPausedAt } from '../domain/team-pause.ts'
import { directChat } from '../domain/work/direct-chat.ts'
import type { WorkKind } from '../domain/work/kinds.ts'
import { callRefusal, chatRefusal, startWork, type WorkCall } from '../domain/work/start-work.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { mcpAccessState } from '../mcp/access.ts'
import type { Renewal, RenewedApp } from './renewal.ts'
import { lastRefresh, makerOf, noteRefresh, patchApp, renewedApp } from './store.ts'

// "Keeping it fresh" (RT.U3-5). Score fetches nothing itself: a refresh is a turn of an agent, which brings the data with
// `apps.set_data` and has no more rights in it than in any other turn. On a schedule it is an ordinary repeating job. When a
// person opens the app it is one turn in the agent's Direct chat: in a group chat it would keep the others' work waiting.

const conflict = (message: string) => new HttpError(409, 'conflict', message)
const NOBODY = 'There is no agent that could renew this app.'
const NOT_KEPT = 'This app isn’t kept fresh. Choose how in its settings.'
const RUNNING = 'A refresh of this app is running already.'
const AGAIN = 'Choose again how to keep it fresh.'
const PAUSED = 'Work is paused, so nothing renews this app right now.'

const titleOf = (name: string) => `Refresh “${name}”`
const promptOf = ({ id, name }: Pick<RenewedApp, 'id' | 'name'>) =>
  `Renew the data of the app “${name}” (\`${id}\`) with apps.set_data. What it shows: read the app first with apps.read, which gives its page and the data it has now. Bring new data of the same form. If you can’t get it, leave the old data as it is and say why.`

const jobIdOf = ({ refresh }: RenewedApp): string | null =>
  typeof refresh === 'object' && 'job' in refresh ? refresh.job : null
const jobOf = (sqlite: DatabaseSync, app: RenewedApp) => {
  const id = jobIdOf(app)
  return id === null ? null : getJob(sqlite, id)
}

/** The agents whose work it is to renew the app. The one that made it may always. */
export function renewersOf(sqlite: DatabaseSync, app: RenewedApp): string[] {
  const { madeBy, refresh } = app
  const others =
    typeof refresh === 'object' && 'recipeSchedule' in refresh
      ? scheduledAgents(sqlite, refresh.recipeSchedule)
      : [jobOf(sqlite, app)?.agentId ?? null]
  return [madeBy, ...others].filter((id) => id !== null)
}

/** The turn is worth nothing without the right to bring data: a sentence then. */
function cannotBring(sqlite: DatabaseSync, { id, name }: { id: string; name: string }) {
  const { enabled, writesEnabled } = mcpAccessState(sqlite, id)
  return enabled && writesEnabled
    ? null
    : `${name} can’t bring new data yet: turn on reading and writing under “Score access” in its settings.`
}

/** The agent that renews the app when no job names one. */
function needAgent(sqlite: DatabaseSync, { madeBy }: RenewedApp) {
  const agent = makerOf(sqlite, madeBy)
  if (!agent) throw conflict(NOBODY)
  const why = cannotBring(sqlite, agent)
  if (why !== null) throw conflict(why)
  return agent
}

/** The app's chat, when the agent can work there; null: its Direct chat. */
function chatFor(sqlite: DatabaseSync, roomId: string | null, agentId: string): string | null {
  if (roomId === null) return null
  const call = { kind: 'schedule', roomId, agentId, spendCapUsd: null } as const
  return chatRefusal(sqlite, roomId, {}) || callRefusal(sqlite, call) ? null : roomId
}

/** The turn of the last opening; null when there was none or its chat is gone. */
function lastRun(sqlite: DatabaseSync, appId: string): (Run & { message_id: string }) | null {
  const { messageId } = lastRefresh(sqlite, appId)
  const row = sqlite.prepare('SELECT job_id FROM messages WHERE id = ?').get(messageId)
  return row === undefined ? null : { message_id: messageId!, job_id: String(row['job_id']) }
}
function openRun(sqlite: DatabaseSync, appId: string) {
  const run = lastRun(sqlite, appId)
  return run && isRunning(sqlite, run) ? run : null
}

/** Takes the job away. What it started goes on, and the app remembers it: two refreshes never run at once. */
function endJob(sqlite: DatabaseSync, app: RenewedApp, now: string): void {
  const id = jobIdOf(app)
  if (id === null) return
  const open = openFires(sqlite, id).find((fire) => isRunning(sqlite, fire))
  if (open) noteRefresh(sqlite, app.id, { at: open.due_at, messageId: open.message_id! })
  if (getJob(sqlite, id)) removeRepeating(sqlite, id, now)
}

/** What went wrong, after what a person did or a restart, isn't the agent's failure. */
const wentWrong = (reason: string): string =>
  `The last refresh ${[STOPPED, RESTARTED].includes(reason) ? 'didn’t finish' : 'failed'}: ${reason}`
const didntRun = (reason: string | null) => `The last refresh didn’t run: ${reason ?? 'its time was missed.'}` // prettier-ignore

function problemOfJob(sqlite: DatabaseSync, app: RenewedApp): string | null {
  const job = jobOf(sqlite, app)
  if (!job) return `Its repeating job was deleted, so nothing renews this app. ${AGAIN}`
  if (job.pausedReason) return `Its repeating job was turned off: ${job.pausedReason}`
  if (!job.enabled) return 'Its repeating job is turned off in Workflows.'
  if (whyNotNow(sqlite, job.agentId) !== null) return PAUSED
  const agent = makerOf(sqlite, job.agentId)
  const why = agent && cannotBring(sqlite, agent)
  if (why) return why
  const { outcome, reason = null } = job.lastFire ?? {}
  if (outcome === 'failed') return wentWrong(reason ?? 'The run didn’t finish.')
  // The one before is bringing the data.
  if (reason === STILL_RUNNING) return null
  return outcome === 'skipped' || outcome === 'missed' ? didntRun(reason) : null
}

function problemOfRecipe(sqlite: DatabaseSync, workflowId: string): string | null {
  const schedule = recipeSchedule(sqlite, workflowId)
  if (!schedule)
    return `Its workflow has no schedule any more, so nothing renews this app. ${AGAIN}`
  if (!schedule.enabled) return 'The schedule of its workflow is turned off.'
  if (teamPausedAt(sqlite) !== null) return PAUSED
  const { outcome, reason = null } = schedule.lastRun ?? {}
  if (outcome === 'failed') return wentWrong(reason ?? 'The run couldn’t start.')
  return outcome === 'missed' ? didntRun(reason) : null
}

function problemOfOpening(sqlite: DatabaseSync, app: RenewedApp): string | null {
  const agent = makerOf(sqlite, app.madeBy)
  if (!agent) return NOBODY
  if (whyNotNow(sqlite, agent.id) !== null) return PAUSED
  const why = cannotBring(sqlite, agent)
  if (why !== null) return why
  const run = lastRun(sqlite, app.id)
  const failed = run && !isRunning(sqlite, run) ? whyFailed(sqlite, run) : null
  return failed === null ? null : wentWrong(failed)
}

/** It starts at once or not at all, and only `lastRefresh` remembers it. */
const OPENING: WorkKind = {
  wanted: () => ({ dropped: 'It never waits.' }),
  started: () => [],
  dropped: () => [],
}

export function createRenewal({
  frozen,
  dispatch,
}: {
  /** Why Score starts no work now, or null. */
  frozen(this: void): string | null
  dispatch(this: void): void
}): Renewal {
  return {
    dispatch,
    choose(sqlite, app, wish, now) {
      const drafts: DomainEventDraft[] = []
      if (typeof wish === 'object' && 'schedule' in wish) {
        const job = jobOf(sqlite, app)
        if (job) {
          patchRepeating(sqlite, job.id, { ...wish, enabled: true }, now, drafts)
          return { refresh: { job: job.id }, drafts }
        }
        const agent = needAgent(sqlite, app)
        endJob(sqlite, app, now)
        const deliverTo = chatFor(sqlite, app.roomId, agent.id) ?? undefined
        const texts = { title: titleOf(app.name), prompt: promptOf(app) }
        const { id } = createRepeating(sqlite, agent.id, { ...texts, ...wish, deliverTo }, now)
        const open = openRun(sqlite, app.id)
        // The first run of the job: so its next time waits for this one to end.
        if (open && claimFire(sqlite, id, now, true, now))
          noteStart(sqlite, { id, dueAt: now }, { jobId: open.job_id!, messageId: open.message_id }, now) // prettier-ignore
        return { refresh: { job: id }, drafts }
      }
      if (wish === 'on_open') needAgent(sqlite, app)
      if (typeof wish === 'object' && !recipeSchedule(sqlite, wish.recipeSchedule))
        throw conflict('This workflow has no schedule. Give it one first, in Workflows.')
      endJob(sqlite, app, now)
      return { refresh: wish, drafts }
    },
    renamed(sqlite, app, before, now) {
      const job = jobOf(sqlite, app)
      const drafts: DomainEventDraft[] = []
      if (!job) return drafts
      const change = {
        ...(job.title === titleOf(before) && { title: titleOf(app.name) }),
        ...(job.description === promptOf({ id: app.id, name: before }) && {
          prompt: promptOf(app),
        }),
      }
      if (Object.keys(change).length > 0) patchRepeating(sqlite, job.id, change, now, drafts)
      return drafts
    },
    deleted(sqlite, app, deleted, now) {
      const id = jobIdOf(app)
      if (id === null) return []
      if (!deleted) return bringBack(sqlite, id, now)
      // One that a person had deleted before must not come back with the app.
      if (getJob(sqlite, id)) putAway(sqlite, id, now)
      else patchApp(sqlite, app.id, { refresh: 'never' }, now)
      return []
    },
    problem(sqlite, appId) {
      const app = renewedApp(sqlite, appId)
      if (app.refresh === 'never') return null
      if (app.refresh === 'on_open') return problemOfOpening(sqlite, app)
      return 'job' in app.refresh
        ? problemOfJob(sqlite, app)
        : problemOfRecipe(sqlite, app.refresh.recipeSchedule)
    },
    start(sqlite, app, why, now) {
      const drafts: DomainEventDraft[] = []
      const answer = (reason: string | null): { answer: AppRefreshResponse; drafts: DomainEventDraft[] } => ({
        answer: reason === null ? { started: true } : { started: false, reason }, drafts,
      }) // prettier-ignore
      const { refresh } = app
      if (refresh === 'never') return answer(NOT_KEPT)
      if (refresh !== 'on_open') {
        if ('recipeSchedule' in refresh)
          return answer('A workflow renews this app. You can run it in Workflows.')
        const job = jobOf(sqlite, app)
        if (!job) return answer(NOT_KEPT)
        if (why === 'opened') return answer('A schedule renews this app.')
        // Asked here: a time that the job skips would be on its record.
        if (openFires(sqlite, job.id).some((fire) => isUnfinished(sqlite, fire)))
          return answer(RUNNING)
        const fired = fireJob(sqlite, job.id, now, now, { byHand: true, hold: frozen() })!
        drafts.push(...fired.drafts)
        const went = fired.outcome === 'started' || fired.outcome === 'waiting'
        return answer(went ? null : (fired.reason ?? 'The job couldn’t start.'))
      }

      const hold = frozen()
      if (hold !== null) return answer(hold)
      const agent = makerOf(sqlite, app.madeBy)
      if (!agent) return answer(NOBODY)
      if (whyNotNow(sqlite, agent.id) !== null) return answer(PAUSED)
      const cannot = cannotBring(sqlite, agent)
      if (cannot !== null) return answer(cannot)
      if (openRun(sqlite, app.id)) return answer(RUNNING)
      const { at } = lastRefresh(sqlite, app.id)
      // Either way: a clock that was ahead when it was stored must not stop the refreshes until then.
      const since = at === null ? Infinity : Math.abs(Date.parse(now) - Date.parse(at))
      if (why === 'opened' && since < APP_REFRESH_EVERY_MS)
        return answer('This app was refreshed less than 15 minutes ago.')
      const roomId = directChat(sqlite, agent.id, now, drafts)
      const call: WorkCall = {
        ...{ kind: 'schedule', startedBy: app.id, callId: now, roomId, agentId: agent.id },
        ...{ spendCapUsd: null, title: titleOf(app.name) },
        opening: `${promptOf(app)}\n\nThis runs because the app was opened. Nobody may be there to answer.`,
        source: { app: 'Apps', ref: app.name, title: null, link: null, triggerId: app.id, missing: [] }, // prettier-ignore
      }
      const refused = chatRefusal(sqlite, roomId, {}) ?? callRefusal(sqlite, call)
      if (refused) return answer(refused.error.message)
      const made = startWork(sqlite, call, now, { kinds: { schedule: OPENING } })
      // In the transaction that reserved the turn: of two windows the second finds it.
      noteRefresh(sqlite, app.id, { at: now, messageId: made.messageId })
      drafts.push(...made.drafts)
      return answer(null)
    },
  }
}
