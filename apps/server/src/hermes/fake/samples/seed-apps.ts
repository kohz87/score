import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { MessagePart } from '@score/contract'
import type { Apps } from '../../../apps/apps.ts'
import type { ScoreDb } from '../../../db/index.ts'
import { insertRoom } from '../../../domain/rooms.ts'
import { getScoreAgent } from '../../../domain/score-agents/store.ts'
import type { MediaStore } from '../../../media/store.ts'
import { COSTS_DATA, COSTS_PAGES, TIMER_PAGE } from '../../../runtimes/score/fake-app-pages.ts'
import { iso } from '../team-seed-helpers.ts'
import { answer, closeTopic, handOver, openTopic } from './sample-turns.ts'

// RT.U3-8: two apps to look at, made the way a person makes them: an agent hands over a page in its direct chat, and it is saved
// as an app. As the other samples only with SCORE_DEMO_SAMPLES=1 in fake mode, and once in a data folder.

const MARK = 'demo_samples_apps'
const HOUR = 3_600_000

interface Handed {
  agentId: string
  key: string
  title: string
  question: string
  words: string
  file: string
  html: string
  hoursAgo: number
}

function directRoom(sqlite: DatabaseSync, agentId: string, at: string): string {
  const found = sqlite
    .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
    .get(agentId)
  if (found) return String(found.id)
  const id = randomUUID()
  insertRoom(
    sqlite,
    { id, name: agentId, kind: 'direct', leadAgentId: agentId, members: [agentId] },
    at,
  )
  return id
}

export interface AppSampleDeps {
  db: ScoreDb
  media: MediaStore
  apps: Apps
}

/** Resolves with whether the apps were stored now. */
export async function seedApps({ db, media, apps }: AppSampleDeps, nowMs = Date.now()) {
  if (db.sqlite.prepare('SELECT 1 FROM meta WHERE key = ?').get(MARK)) return false

  const handed = (page: Handed) => {
    const stored = media.store(Buffer.from(page.html), 'text/html', page.file)
    const part: MessagePart = { kind: 'document', name: page.file, ...stored }
    return db.tx((sqlite) => {
      const start = nowMs - page.hoursAgo * HOUR
      const roomId = directRoom(sqlite, page.agentId, iso(start))
      const topic = openTopic(sqlite, roomId, page.key, page.title, start)
      answer(sqlite, topic, page.agentId, page.question, page.words)
      const messageId = handOver(sqlite, media, topic, page.agentId, [part])
      closeTopic(sqlite, topic)
      return { roomId, messageId, file: { kind: 'document', mediaId: part.mediaId }, etag: null } as const // prettier-ignore
    })
  }

  // First of all: a start that is cut off leaves one app less, never two of one.
  db.tx((sqlite) =>
    sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(MARK, iso(nowMs)),
  )
  const timer = handed({
    ...{ agentId: 'designer', key: 'app_timer', title: 'Stand-up timer', hoursAgo: 26 },
    question: 'Make us a timer for the stand-up, as a page.',
    words: 'Here it is. Change who speaks and for how long under the buttons.',
    ...{ file: 'standup-timer.html', html: TIMER_PAGE },
  })
  await apps.create(timer)

  // Without this agent nobody could renew the other one.
  const tester = 'tester'
  if (!db.read((sqlite) => getScoreAgent(sqlite, tester))) return true
  const [first, second, waiting] = COSTS_PAGES
  const dashboard = handed({
    ...{ agentId: tester, key: 'app_costs', title: 'Cost dashboard', hoursAgo: 25 },
    question: 'Make me a page of what each day of the week cost.',
    words: 'Done. Its figures are data of their own, so I can renew them without a new page.',
    ...{ file: 'cost-dashboard.html', html: first.html },
  })
  const { id } = await apps.create(dashboard)
  await apps.renew(id, { data: COSTS_DATA, agentId: tester }, () => {})
  const propose = ({ html, note }: (typeof COSTS_PAGES)[number]) =>
    apps.propose(id, { html, note, agentId: tester, runId: null })
  await propose(second)
  await apps.decide(id, 2, 'accept')
  await apps.change(id, {
    asksModel: true,
    refresh: { schedule: '0 8 * * 1', timezone: 'UTC' },
  })
  await propose(waiting)
  return true
}
