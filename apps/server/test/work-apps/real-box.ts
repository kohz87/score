import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { expect } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase } from '../../src/db/index.ts'
import { liveApps } from '../../src/start-server-work-screens.ts'
import { appDisk } from '../../src/work-apps/disk-watch.ts'
import { appMemory } from '../../src/work-apps/memory.ts'
import type { Postgres } from '../../src/work-apps/postgres.ts'
import type { UnitKind } from '../../src/desks/box/desk-units.ts'
import type { AppStart, WorkApps } from '../../src/work-apps/types.ts'
import { migrationDir } from '../db-helpers.ts'
import { realClock } from '../score/engine-helpers.ts'

// Apps in their real box, for the tests of it: temporary folders, no package from anywhere and no internet.

export const never = new AbortController().signal
export const VALUE = 'made-up value of an app'

export const processesWith = (words: string): string[] =>
  readdirSync('/proc').filter((pid) => {
    if (!/^\d+$/.test(pid)) return false
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').includes(words)
    } catch {
      return false
    }
  })

export async function realBox(postgres?: Postgres | null, unit?: UnitKind) {
  /** What the computer says of its free space: a test's own answer, for the folders of tests are often small. */
  const disk = { ...appDisk, left: Infinity, free: () => Promise.resolve(disk.left) }
  /** The same of its memory. */
  const memory = { ...appMemory, left: Infinity, available: () => memory.left }
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'apps-')))
  const [copy, project] = [join(top, 'copy'), join(top, 'person')]
  for (const name of ['home', 'work', 'copy', 'person']) mkdirSync(join(top, name))
  const db = openDatabase(join(top, 'score.db'))
  migrate(db, migrationDir)
  const errors: unknown[] = []
  const installationId = randomBytes(8).toString('hex')
  let open = () => ({ VALUE })
  const server = () =>
    liveApps({
      config: loadConfig({
        ...{ SCORE_MODE: 'live', SCORE_HOME: join(top, 'home') },
        ...{ SCORE_WORKSPACES: join(top, 'work'), HERMES_HOME: join(top, 'hermes') },
      }),
      ...{ db, clock: realClock, installationId },
      ...{ disk, unit, memory },
      ...(postgres === undefined ? {} : { postgres: () => postgres }),
      seals: { seal: () => '', open: () => open() },
      onError: (error) => void errors.push(error),
    })
  const apps = server()
  await apps.cleanUp()
  const start = async (
    over: Partial<AppStart['setting']> & Partial<Omit<AppStart, 'setting'>> = {},
    on: WorkApps = apps,
    signal = never,
  ) => {
    const { goalId = 'goal-1', newData = false, ...rest } = over
    const setting = {
      ...{ folder: project, command: 'node app.mjs one', address: 'http://localhost:4123' },
      ...{ values: [], database: null, prepare: [], ...rest },
    }
    for (let n = 0; ; n += 1)
      try {
        return await on.start({ setting, copy, goalId, newData }, signal)
      } catch (error) {
        if (n > 100 || !(error as Error).message.includes('still looking')) throw error
        await realClock.sleep(100, never)
      }
  }
  type App = Awaited<ReturnType<typeof start>>
  const said = (line: Duplex, words: string) =>
    new Promise<string>((resolve) => {
      let all = ''
      line.on('data', (bytes) => (all += String(bytes)))
      line.on('end', () => (line.destroy(), resolve(all)))
      line.on('close', () => resolve(all))
      line.write(words)
      line.resume()
    })
  return {
    ...{ disk, memory },
    opens: (next: () => { VALUE: string }) => void (open = next),
    ...{ top, copy, project, db, errors, server, apps, start },
    get: async (app: App, path: string, value?: string) => {
      const query = value === undefined ? '' : `?path=${encodeURIComponent(value)}`
      const line = (await app.way.connect())!
      const answer = await said(line, `GET ${path}${query} HTTP/1.1\r\nHost: localhost:4123\r\nConnection: close\r\n\r\n`) // prettier-ignore
      const body = answer.slice(answer.indexOf('\r\n\r\n') + 4)
      return JSON.parse(/chunked/i.test(answer) ? body.split('\r\n')[1]! : body) as unknown
    },
    /** No row, no folder of a start, and no process with these words in its command. */
    nothingLeft: async (words: string) => {
      const rows = () => db.sqlite.prepare('SELECT 1 FROM work_app_runs').all()
      const kept = () => (existsSync(places) ? readdirSync(places) : [])
      const places = join(top, 'work', 'desks', '.apps')
      for (
        let n = 0;
        n < 200 && processesWith(words).length + rows().length + kept().length > 0;
        n += 1
      )
        await realClock.sleep(50, never)
      expect(processesWith(words)).toEqual([])
      expect([rows(), kept()]).toEqual([[], []])
    },
    close: async () => {
      await apps.close()
      db.close()
      rmSync(top, { recursive: true, force: true })
      expect(errors).toEqual([])
    },
  }
}
