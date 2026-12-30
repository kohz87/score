import type { GoalOrders } from '@score/contract'
import { join } from 'node:path'
import { loadConfig } from '../../src/config.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { newestOrders, writeOrders } from '../../src/domain/goals/store.ts'
import { MediaStore } from '../../src/media/store.ts'
import { realOf } from '../../src/runtimes/coding/asks/files.ts'
import type { ScreenAnswer, ScreenTurn } from '../../src/runtimes/coding/screen/types.ts'
import { codingFolderOf } from '../../src/engines/engine-of.ts'
import { buildDesks, type ServerDesks } from '../../src/start-server-desks.ts'
import { fakeWorkApps } from '../../src/work-apps/fake-apps.ts'
import { putApp, type AppSeals } from '../../src/work-apps/store.ts'
import { createWorkScreens } from '../../src/work-apps/turn-screens.ts'
import type { AppCommand, WorkApps } from '../../src/work-apps/types.ts'
import { connections, dir } from '../db-helpers.ts'
import { world, type World } from '../goals/work-helpers.ts'
import { realClock } from '../score/engine-helpers.ts'

// A goal at work with made-up programs, and the real screens of its agents on fake mode's desks: no process and no connection.

export const SITE = 'http://localhost:3000'
export const seals: AppSeals = { seal: (_f, _n, value) => `sealed:${value}`, open: () => ({}) }
export const never = new AbortController().signal

export async function screens(
  over: { command?: string; apps?: WorkApps; browser?: string[]; desktop?: string[] } = {},
) {
  const { command = 'node server.mjs', desktop = [] } = over
  const { browser = desktop.length ? [] : ['atlas', 'birch'] } = over
  const kindOf = (id: string) => (desktop.includes(id) ? 'desktop' : 'browser')
  const w: World = await world({ screens: { atlas: kindOf('atlas') } })
  const { sqlite, ingest } = w
  const db = connections.find((one): one is ScoreDb => 'sqlite' in one && one.sqlite === sqlite)!
  sqlite.exec(
    'UPDATE coding_agents SET browser = 0, desktop = 0; DELETE FROM work_apps; DELETE FROM watch_frames',
  )
  for (const id of browser) sqlite.prepare('UPDATE coding_agents SET browser = 1 WHERE id = ?').run(id) // prettier-ignore
  for (const id of desktop) sqlite.prepare('UPDATE coding_agents SET desktop = 1 WHERE id = ?').run(id) // prettier-ignore
  const screensOf = (ids: string[]): GoalOrders['screens'] =>
    Object.fromEntries(ids.map((id) => [id, kindOf(id)]))
  /** As when the person changes the card. */
  const wants = (ids: string[]) => {
    const { orders } = newestOrders(sqlite, w.id)
    writeOrders(sqlite, w.id, { ...orders, screens: screensOf(ids) }, new Date().toISOString())
  }
  const folder = realOf(codingFolderOf(sqlite, 'atlas')!)
  putApp(
    sqlite,
    { folder, command, address: SITE, values: [], database: null },
    '2026-12-28T00:00:00.000Z',
  )
  const errors: unknown[] = []
  const config = loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: join(dir, 'home') })
  const makeDesks = () =>
    buildDesks({
      ...{ config, db, installationId: 'none', madeUp: true },
      onError: (error) => errors.push(error),
      onNote: () => undefined,
    })
  const desks = makeDesks()
  const media = new MediaStore(db, join(dir, 'media'))
  const real = over.apps ?? fakeWorkApps()
  const running = {
    now: 0,
    most: 0,
    starts: 0,
    newData: [] as boolean[],
    prepare: [] as AppCommand[],
  }
  const apps: WorkApps = {
    ...real,
    async start(asked, signal) {
      running.starts += 1
      running.newData.push(asked.newData ?? false)
      running.prepare = asked.setting.prepare
      const app = await real.start(asked, signal)
      running.now += 1
      running.most = Math.max(running.most, running.now)
      let over = false
      return {
        ...app,
        async end() {
          await app.end()
          if (!over) running.now -= 1
          over = true
        },
      }
    },
  }
  const makeScreens = (desks: ServerDesks) => {
    const made = createWorkScreens({
      ...{ db, ingest, media, desks: desks.apps, apps, seals, clock: realClock },
      toolText: (bytes) => bytes.toString(),
    })
    const begin = (agentId = 'atlas', turnId = w.now()?.turnId ?? 'none') =>
      made.begin({ agentId, runId: 'run-1', turnId })
    return { made, begin }
  }
  return {
    ...{ w, sqlite, db, desks, media, wants, errors, running, folder },
    ...{ ...makeScreens(desks), makeDesks, makeScreens },
    refsOf: () => sqlite.prepare('SELECT id, refs FROM media ORDER BY rowid').all(),
    async close() {
      await this.desks.close()
      await w.close()
    },
  }
}
/** Score is started again: the same rows, and nothing else of what it knew. */
export async function again(s: Awaited<ReturnType<typeof screens>>): Promise<typeof s> {
  await s.desks.close()
  const desks = s.makeDesks()
  return { ...s, desks, ...s.makeScreens(desks) }
}

export const use = (turn: ScreenTurn, name: string, input: object = {}): Promise<ScreenAnswer> => {
  const tool = turn.tools.find((one) => one.name === name)!
  return turn.call(name, tool.input.parse(input), never)
}
/** The ref of the element with this name in what "look" said. */
export const refOf = (answer: ScreenAnswer, name: string): string =>
  new RegExp(`(e\\d+)[^\\n]*${name}`).exec(answer.text)?.[1] ?? 'e0'
