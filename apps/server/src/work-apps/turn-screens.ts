import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'
import { appWorks, noteAppFailure } from '../domain/goals/work/app-failures.ts'
import { addFinding, seenAgain } from '../domain/goals/work/findings.ts'
import { noteMemory, stepOfTurn, workOfGoal } from '../domain/goals/work/store.ts'
import { goalEvent, goalRow, newestOrders } from '../domain/goals/store.ts'
import { onDesktop, recordFrame, retainFrameImage } from '../domain/watch-store.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import type { MediaStore } from '../media/store.ts'
import { chromeOnDesktop } from '../desks/box/start.ts'
import type { ScreenKind } from '../desks/types.ts'
import { createDesktopTurn } from '../runtimes/coding/screen/desktop-turn.ts'
import type { HeldDeps, TurnApp } from '../runtimes/coding/screen/held-screen.ts'
import { createScreenTurn } from '../runtimes/coding/screen/screen-turn.ts'
import type { CodingScreens, ScreenPicture, ScreenTurn } from '../runtimes/coding/screen/types.ts'
import { codingScreen } from '../runtimes/coding/store.ts'
import type { AppDesks } from '../start-server-desks.ts'
import { appCommands, goalFolder } from '../runtimes/coding/long-work/goal-list.ts'
import { appCommandProblem } from './settings.ts'
import { appOfFolder, type AppSeals } from './store.ts'
import { AppError, AppFailed, AppWaits, type RunningApp, type WorkApps } from './types.ts'

// Which turns of coding agents have a screen, and what it shows (decisions 249 and 250): only a turn that works on a goal, of an agent
// whose switch is on and for whom the goal's card says the same: "Browser" or "Desktop". What it shows is the app in that goal's own copy.

const UNKNOWN =
  'Score doesn’t know yet how to start this app. The person can say it on your page, under Tools › Screen. Go on without looking, and say in your answer that you couldn’t look.'
const BUSY = 'The screen is still ending an earlier turn. Try again in a moment.'
/** For the calls of a turn whose screen a person took away meanwhile: by its switch, by the other kind, or by "Remove" (DT-28). */
const CHANGED: Readonly<Record<ScreenKind, string>> = {
  browser: 'A person changed or turned off this screen meanwhile. Go on without it.',
  desktop: 'A person removed this desktop or switched it off meanwhile. Go on without it.',
}
const NO_PICTURE = 'Score couldn’t keep the picture, so nothing was noted.'

export interface WorkScreensDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  media: Pick<MediaStore, 'store'>
  desks: AppDesks
  apps: WorkApps
  seals: AppSeals
  toolText(bytes: Buffer): string
  clock: HeldDeps['clock']
}

/** The goal that this turn may look at, and on which screen; or null. */
function goalOfTurn(
  sqlite: DatabaseSync,
  turnId: string,
  agentId: string,
): { goalId: string; kind: ScreenKind } | null {
  const step = stepOfTurn(sqlite, turnId)
  // A draft of the card only reads (`onlyLooks`).
  if (!step || step.part_id === null || step.agent_id !== agentId) return null
  const kind = codingScreen(sqlite, agentId)
  const { orders } = newestOrders(sqlite, step.goal_id)
  return kind !== null && orders.screens[agentId] === kind ? { goalId: step.goal_id, kind } : null
}
/** Whether a goal may still start an app with its database: it isn't over, and its copy is there. */
export function keepsDatabase(sqlite: DatabaseSync, goalId: string): boolean {
  const row = sqlite
    .prepare(
      'SELECT g.state FROM goals g JOIN work_copies c ON c.root = g.work_copy WHERE g.id = ?',
    )
    .get(goalId)
  return row !== undefined && row['state'] !== 'ended'
}
/** The real folder of the project that a goal works on: the one its copy was made of, whoever has the goal now. */
function projectOf(sqlite: DatabaseSync, goalId: string): string | null {
  const work = workOfGoal(sqlite, goalId)
  if (!work) return null
  const { starts } = newestOrders(sqlite, goalId).orders
  return goalFolder(sqlite, starts, work.job_id, work.root ?? undefined)
}

export function createWorkScreens(deps: WorkScreensDeps): CodingScreens {
  const { db, ingest, media, desks, apps, toolText, clock, seals } = deps
  /** One turn at a time has an agent's screen, until all of it is gone. */
  const held = new Map<string, { turn: ScreenTurn; kind: ScreenKind }>()
  const running = new Set<string>()

  /** Null: too large, or the store is full. */
  const keep = ({ type, bytes }: ScreenPicture): string | null => {
    try {
      return media.store(bytes, type).mediaId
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
      async start({ fresh, newData }, signal) {
        if (app && !fresh && !newData && app.gone() === null) return app.way
        await end()
        const { setting, copy } = db.read((sqlite) => {
          const folder = projectOf(sqlite, goalId)
          const app = folder === null ? null : appOfFolder(sqlite, folder)
          const setting = app && { ...app, prepare: appCommands(sqlite, app.folder) }
          return { setting, copy: workOfGoal(sqlite, goalId)?.root ?? '' }
        })
        if (!setting) throw new AppError(UNKNOWN)
        // The rules of now, and the scripts of the copy: the agent may have changed what the person said yes to.
        for (const { command } of [...setting.prepare, setting]) {
          const refused = appCommandProblem(command, copy)
          if (refused !== null) throw new AppError(`Score doesn’t start the app. ${refused}`)
        }
        try {
          app = await apps.start({ setting, copy, goalId, newData }, signal)
        } catch (error) {
          if (error instanceof AppFailed)
            await ofGoal(goalId, (sqlite) => noteAppFailure(sqlite, goalId, error.message))
          if (error instanceof AppWaits)
            await ofGoal(goalId, (sqlite) => noteMemory(sqlite, goalId, error.note))
          throw error
        }
        running.add(goalId)
        await ofGoal(goalId, (sqlite) => {
          appWorks(sqlite, goalId)
          noteMemory(sqlite, goalId, null)
        })
        return app.way
      },
      gone: () => (app === null ? 'The app doesn’t run.' : app.gone()),
      end,
    }
  }

  return {
    begin({ agentId, runId, turnId }) {
      const begun = db.read((sqlite) => goalOfTurn(sqlite, turnId, agentId))
      if (begun === null) return null
      const { goalId, kind } = begun
      const seen = (mediaId: string, now: string) => ({ agentId, mediaId, now })
      const parts: HeldDeps = {
        ...{ part: desks.part, app: appOf(goalId), toolText, clock },
        user: { agentId, runId, sessionId: `work:${turnId}` },
        desk: { lend: (way) => desks.lend(agentId, way), end: () => desks.end(agentId) },
        take() {
          const now = held.get(agentId)?.turn
          if (now === turn) return null
          if (now) return BUSY
          if (db.read((sqlite) => codingScreen(sqlite, agentId)) !== kind) return CHANGED[kind]
          held.set(agentId, { turn, kind })
          return null
        },
        async step(caption, page, picture) {
          const mediaId = picture ? keep(picture) : null
          const shown = onDesktop(mediaId)
          const { imageUrl } = shown.payload
          const payload =
            page === null
              ? shown.payload
              : { url: page.address, title: page.title || null, imageUrl }
          await write((sqlite, at) => {
            const draft = { surface: shown.surface, payload, caption, suffix: '' }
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
          async add(finding, picture) {
            const id = keep(picture)
            if (id === null) return NO_PICTURE
            return ofGoal(goalId, (sqlite, now) =>
              addFinding(sqlite, goalRow(sqlite, goalId), finding, seen(id, now)),
            )
          },
          async again(look, picture) {
            const id = keep(picture)
            if (id === null) return NO_PICTURE
            return ofGoal(goalId, (sqlite, now) =>
              seenAgain(sqlite, goalRow(sqlite, goalId), look, seen(id, now)),
            )
          },
        },
      }
      const mine =
        kind === 'browser'
          ? createScreenTurn(parts)
          : createDesktopTurn({ ...parts, chrome: chromeOnDesktop })
      const turn: ScreenTurn = {
        ...mine,
        end: (why) =>
          mine.end(why).finally(() => {
            if (held.get(agentId)?.turn === turn) held.delete(agentId)
          }),
      }
      return turn
    },
    async stop(agentId) {
      const now = held.get(agentId)
      await now?.turn.end(CHANGED[now.kind])
    },
    noDesktop: () => desks.part.unready('desktop'),
    appRuns: (goalId) => running.has(goalId),
    unready: () => apps.unready(),
    needsPostgres: () => apps.needsPostgres(),
    hasRoom: (copy) => apps.hasRoom(copy),
    seals,
  }
}
