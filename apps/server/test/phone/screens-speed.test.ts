import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import {
  newestOf,
  screenDetail,
  worksOnScreen,
  type Look,
} from '../../src/phone/api/screens-view.ts'
import { insertRow } from '../db-helpers.ts'

// The screens of an agent that has done much (NEW A8-12): a look costs the same after ten steps as after fifty thousand.

let dir = ''
let db: ScoreDb | undefined
afterEach(() => {
  db?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const at = '2026-12-27T08:00:00.000Z'
const look: Look = { status: { state: 'running' }, held: false, sharedHeld: false }

test('neither a row nor a page grows with the steps, whatever kind they are of', () => {
  dir = mkdtempSync(join(tmpdir(), 'score-screens-'))
  db = openDatabase(join(dir, 'score.db'))
  const { sqlite } = db
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const agents = ['few', 'shared', 'own', 'commands', 'fetched'] as const
  db.tx(() => {
    for (const agent of agents) {
      insertRow(sqlite, 'runs', { id: agent, profile: agent, origin: 'score', status: 'running', started_at: at, updated_at: at }) // prettier-ignore
      const insert = sqlite.prepare('INSERT INTO watch_frames (agent_id, seq, at, run_id, surface, payload, caption, screen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)') // prettier-ignore
      const kind = agent === 'commands' ? 'terminal' : 'browser'
      const screen = agent === 'shared' || agent === 'own' ? agent : null
      for (let n = 1; n <= (agent === 'few' ? 10 : 50_000); n++)
        insert.run(agent, n, at, agent, kind, '{"url":"https://shop.example/"}', 'A step', screen)
    }
  })
  /** The quickest of many: what else the computer does makes some slower, and none quicker. */
  const cost = (agent: string) => {
    let best = Infinity
    for (let n = 0; n < 40; n++) {
      const from = performance.now()
      screenDetail(sqlite, agent, look, Date.parse(at))
      worksOnScreen(sqlite, agent)
      newestOf(sqlite, agent)
      best = Math.min(best, performance.now() - from)
    }
    return best
  }
  const few = cost('few')
  for (const agent of agents) expect(cost(agent), agent).toBeLessThan(few * 3 + 1)
}, 60_000)
