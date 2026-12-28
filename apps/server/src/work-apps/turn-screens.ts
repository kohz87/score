import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { folderOfChat } from '../code/copies/copy-chat.ts'
import type { ScoreDb } from '../db/index.ts'
import { appWorks, noteAppFailure } from '../domain/goals/work/app-failures.ts'
import { addFinding, seenAgain } from '../domain/goals/work/findings.ts'
import { stepOfTurn, workOfGoal } from '../domain/goals/work/store.ts'
import { goalEvent, goalRow, newestOrders } from '../domain/goals/store.ts'
import { recordFrame, retainFrameImage } from '../domain/watch-store.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import type { MediaStore } from '../media/store.ts'
import { realOf } from '../runtimes/coding/asks/files.ts'
import { createScreenTurn, type ScreenTurnDeps, type TurnApp } from '../runtimes/coding/screen/screen-turn.ts' // prettier-ignore
import type { CodingScreens, ScreenTurn } from '../runtimes/coding/screen/types.ts'
import { getCodingAgent } from '../runtimes/coding/store.ts'
import type { AppDesks } from '../start-server-desks.ts'
import { appOfFolder, type AppSeals } from './store.ts'
import { AppError, AppFailed, type RunningApp, type WorkApps } from './types.ts'

// Which turns of coding agents have a screen, and what it shows (decisions 248 and 249): only a turn that works on a goal, of an agent
// whose switch is on and for whom the goal's card says "Browser". What it shows is the app in that goal's own copy.

const UNKNOWN =
  'Score doesn’t know yet how to start this app. The person can say it on your page, under Tools › Screen. Go on without looking, and say in your answer that you couldn’t look.'
const NO_PICTURE = 'Score couldn’t keep the picture, so nothing was noted.'

export interface WorkScreensDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  media: Pick<MediaStore, 'store'>
  desks: AppDesks
  apps: WorkApps
  seals: AppSeals
  toolText(bytes: Buffer): string
  clock: ScreenTurnDeps['clock']
}

/** The goal that this turn may look at, or null. */
function goalOfTurn(sqlite: DatabaseSync, turnId: string, agentId: string): string | null {
  const step = stepOfTurn(sqlite, turnId)
  // A draft of the card only reads (`onlyLooks`).
  if (!step || step.part_id === null || step.agent_id !== agentId) return null
  if (!getCodingAgent(sqlite, agentId)?.browser) return null
  const { orders } = newestOrders(sqlite, step.goal_id)
  return orders.screens[agentId] === 'browser' ? step.goal_id : null
}
/** The real folder of the project that a goal works on. */
function projectOf(sqlite: DatabaseSync, goalId: string): string | null {
  const work = workOfGoal(sqlite, goalId)
  if (!work) return null
  const { starts } = newestOrders(sqlite, goalId).orders
  try {
    return realOf(folderOfChat(sqlite, { agentId: starts, jobId: work.job_id }).chosen)
  } catch (error) {
    if (error instanceof HttpError) return null
    throw error
  }
}

export function createWorkScreens(deps: WorkScreensDeps): CodingScreens {
  const { db, ingest, media, desks, apps } = deps
  /** One turn at a time has an agent's screen, until all of it is gone. */
  const held = new Map<string, ScreenTurn>()
  const running = new Set<string>()

  /** Null: too large, or the store is full. */
  const keep = (png: Buffer): string | null => {
    try {
      return media.store(png, 'image/png').mediaId
    } catch (error) {
      if (error instanceof HttpError) return null
      throw error
    }
  }
  async function write<T>(
    work: (sqlite: DatabaseSync, now: string) => { answer: T; events: DomainEventDraft[] },
  ): Promise<T> {
    let answer!: T
    await ingest.submit({
      ...{ source: 'work-screens', identity: randomUUID() },
      apply({ sqlite, now }) {
        const done = work(sqlite, now)
        answer = done.answer
        return done.events
      },
    })
    return answer
  }
  const ofGoal = <T>(goalId: string, work: (sqlite: DatabaseSync, now: string) => T) =>
    write((sqlite, now) => {
      const answer = work(sqlite, now)
      return { answer, events: [goalEvent(goalRow(sqlite, goalId))] }
    })

  function appOf(goalId: string): TurnApp {
    let app: RunningApp | null = null
    const end = async () => {
      const old = app
      app = null
      if (!old) return
      await old.end()
      running.delete(goalId)
      await ofGoal(goalId, () => undefined)
    }
    return {
      async start(fresh, signal) {
        if (app && !fresh && app.gone() === null) return app.way
        await end()
        const { setting, copy } = db.read((sqlite) => {
          const folder = projectOf(sqlite, goalId)
          const setting = folder === null ? null : appOfFolder(sqlite, folder)
          return { setting, copy: workOfGoal(sqlite, goalId)?.root ?? '' }
        })
        if (!setting) throw new AppError(UNKNOWN)
        try {
          app = await apps.start({ setting, copy }, signal)
        } catch (error) {
          if (error instanceof AppFailed)
            await ofGoal(goalId, (sqlite) => noteAppFailure(sqlite, goalId, error.message))
          throw error
        }
        running.add(goalId)
        await ofGoal(goalId, (sqlite) => appWorks(sqlite, goalId))
        return app.way
      },
      gone: () => (app === null ? 'The app doesn’t run.' : app.gone()),
      end,
    }
  }

  return {
    begin({ agentId, runId, turnId }) {
      const goalId = db.read((sqlite) => goalOfTurn(sqlite, turnId, agentId))
      if (goalId === null) return null
      const seen = (mediaId: string, now: string) => ({ agentId, mediaId, now })
      const mine: ScreenTurn = createScreenTurn({
        ...{ part: desks.part, app: appOf(goalId), toolText: deps.toolText, clock: deps.clock },
        user: { agentId, runId, sessionId: `work:${turnId}` },
        desk: { lend: (way) => desks.lend(agentId, way), end: () => desks.end(agentId) },
        take() {
          const now = held.get(agentId)
          if (now && now !== turn) return false
          held.set(agentId, turn)
          return true
        },
        async step(caption, page, png) {
          const mediaId = png ? keep(png) : null
          const payload = {
            ...{ url: page.address, title: page.title || null },
            imageUrl: mediaId === null ? null : `/api/media/${mediaId}`,
          }
          await write((sqlite, at) => {
            const draft = { surface: 'browser' as const, payload, caption, suffix: '' }
            const about = { agentId, at, sessionId: null, toolCallId: null }
            retainFrameImage(sqlite, draft, about, mediaId)
            const frame = recordFrame(sqlite, {
              ...{ agentId, runId, at, callKey: null },
              ...draft,
            })
            return { answer: undefined, events: [{ type: 'watch.frame', data: frame }] }
          })
        },
        findings: {
          async add(finding, png) {
            const id = keep(png)
            if (id === null) return NO_PICTURE
            return ofGoal(goalId, (sqlite, now) =>
              addFinding(sqlite, goalRow(sqlite, goalId), finding, seen(id, now)),
            )
          },
          async again(number, fixed, png) {
            const id = keep(png)
            if (id === null) return NO_PICTURE
            return ofGoal(goalId, (sqlite, now) =>
              seenAgain(sqlite, goalRow(sqlite, goalId), { number, fixed }, seen(id, now)),
            )
          },
        },
      })
      const turn: ScreenTurn = {
        ...mine,
        end: () =>
          mine.end().then(() => {
            if (held.get(agentId) === turn) held.delete(agentId)
          }),
      }
      return turn
    },
    async stop(agentId) {
      await held.get(agentId)?.end()
    },
    appRuns: (goalId) => running.has(goalId),
    unready: () => apps.unready(),
    seals: deps.seals,
  }
}
