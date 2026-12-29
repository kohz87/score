import { MessagePartSchema, type MessagePart } from '@score/contract'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { z } from 'zod'
import { loadConfig } from '../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../src/db/index.ts'
import { filesOf } from '../src/domain/exchanges/chat-files.ts'
import { chatMade } from '../src/domain/exchanges/chat-results.ts'
import { ensureTeamRoom } from '../src/domain/team-room.ts'
import { homeWork } from '../src/domain/work-status/home.ts'
import { REQUESTS_ROOM } from '../src/fake/samples/sample-requests.ts'
import { SAMPLES_ROOM, seedSamples } from '../src/fake/samples/seed-samples.ts'
import { seedWorkStatus } from '../src/fake/samples/seed-work-status.ts'
import { seedFakeTeam } from '../src/fake/team-seed.ts'
import { MediaStore } from '../src/media/store.ts'

// RT.U1-11: the sample chats of fake mode. Seeded once, whole, into a new or a used data folder, and never in live mode.
let dir: string
let db: ScoreDb
let folder: string
let media: MediaStore
const NOW = Date.parse('2026-12-23T08:00:00.000Z')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-samples-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../migrations/', import.meta.url)))
  folder = mkdtempSync(join(tmpdir(), 'score-samples-folder-'))
  media = new MediaStore(db, join(dir, 'media'))
  db.tx((sqlite) =>
    ensureTeamRoom(
      sqlite,
      ['lead', 'builder', 'reviewer', 'designer'],
      new Date(NOW).toISOString(),
    ),
  )
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const count = (sql: string, ...args: string[]) =>
  Number((db.sqlite.prepare(sql).get(...args) as { n: number }).n)
const rooms = () => count('SELECT count(*) AS n FROM rooms WHERE name = ?', SAMPLES_ROOM)
const messages = () => count('SELECT count(*) AS n FROM messages')
const parts = (): MessagePart[] =>
  (db.sqlite.prepare('SELECT parts FROM messages').all() as { parts: string }[]).flatMap((row) =>
    z.array(MessagePartSchema).parse(JSON.parse(row.parts)),
  )

test('a used data folder gets the samples once, and a deleted room does not come back', async () => {
  seedFakeTeam(db.sqlite, NOW)
  const before = messages()
  expect(seedSamples({ db, media, folder }, NOW)).toBe(true)
  const after = messages()
  expect(rooms()).toBe(1)
  expect(after).toBeGreaterThan(before + 30)
  expect(seedSamples({ db, media, folder }, NOW + 60_000)).toBe(false)
  expect([rooms(), messages()]).toEqual([1, after])
  db.sqlite.prepare("UPDATE rooms SET name = 'Renamed' WHERE name = ?").run(SAMPLES_ROOM)
  expect(seedSamples({ db, media, folder }, NOW + 120_000)).toBe(false)
  expect(rooms()).toBe(0)
})

test('a start that is cut off leaves nothing, and the next one makes all of it', async () => {
  const before = messages()
  db.sqlite.exec(
    "CREATE TRIGGER cut BEFORE INSERT ON agent_questions BEGIN SELECT RAISE(ABORT, 'cut off'); END",
  )
  expect(() => seedSamples({ db, media, folder }, NOW)).toThrow('cut off')
  expect([rooms(), messages()]).toEqual([0, before])
  db.sqlite.exec('DROP TRIGGER cut')
  expect(seedSamples({ db, media, folder }, NOW)).toBe(true)
  expect(rooms()).toBe(1)
})

const pageJobs = () => count("SELECT count(*) AS n FROM jobs WHERE title = 'A page'")

test('the page is the newest of the room, and a data folder that has the older samples gets it once', async () => {
  seedSamples({ db, media, folder }, NOW)
  expect(pageJobs()).toBe(1)
  const last = db.sqlite
    .prepare(
      `SELECT j.title, m.parts FROM messages m JOIN jobs j ON j.id = m.job_id JOIN rooms r ON r.id = m.room_id
       WHERE r.name = ? ORDER BY m.created_at DESC LIMIT 1`,
    )
    .get(SAMPLES_ROOM) as { title: string; parts: string }
  expect([last.title, last.parts.includes('costs-last-week.html')]).toEqual(['A page', true])

  // As it was before: everything but the page and its mark.
  const older = () => {
    db.sqlite.exec("DELETE FROM meta WHERE key = 'demo_samples_page'")
    db.sqlite.exec("UPDATE jobs SET title = 'Older' WHERE title = 'A page'")
  }
  older()
  const before = messages()
  expect(seedSamples({ db, media, folder }, NOW + 60_000)).toBe(false)
  expect([pageJobs(), rooms(), messages()]).toEqual([1, 1, before + 6])
  seedSamples({ db, media, folder }, NOW + 120_000)
  expect([pageJobs(), messages()]).toEqual([1, before + 6])
  // The person renamed the room: nothing comes back.
  older()
  db.sqlite.prepare("UPDATE rooms SET name = 'Renamed' WHERE name = ?").run(SAMPLES_ROOM)
  seedSamples({ db, media, folder }, NOW + 180_000)
  expect(pageJobs()).toBe(0)
})

test('the folders come once into the older samples; their files are there except the one that is gone', async () => {
  const siteJobs = () => count("SELECT count(*) AS n FROM jobs WHERE title = 'A small site'")
  seedSamples({ db, media, folder }, NOW)
  expect(siteJobs()).toBe(1)
  db.sqlite.exec("DELETE FROM meta WHERE key = 'demo_samples_folders'")
  db.sqlite.exec("UPDATE jobs SET title = 'Older' WHERE title = 'A small site'")
  seedSamples({ db, media, folder }, NOW + 60_000)
  seedSamples({ db, media, folder }, NOW + 120_000)
  expect(siteJobs()).toBe(1)
  const { id } = db.sqlite.prepare('SELECT id FROM rooms WHERE name = ?').get(SAMPLES_ROOM) as {
    id: string
  }
  const job = chatMade(db.sqlite, id, 8).jobs.find(({ title }) => title === 'A small site')!
  const { files } = filesOf(job.made, new Map([['builder', [folder]]]))
  const there = files.flatMap(({ source, target }) =>
    target.kind === 'workspace'
      ? [[target.path, source, existsSync(join(folder, target.path))]]
      : [],
  )
  expect(there.toSorted()).toEqual([
    ['site/README.md', 'written', true],
    ['site/data/stops.csv', 'written', true],
    ['site/index.html', 'handed', true],
    ['site/old-front-page.html', 'written', false],
    ['site/pictures/chart.png', 'written', true],
    ['site/scripts/map.ts', 'written', true],
    ['site/styles/page.css', 'written', true],
  ])
})

test('the chat with many requests comes once: ten wait, the others ended in every way', async () => {
  const byStatus = () =>
    db.sqlite
      .prepare(
        `SELECT a.status, count(*) AS n FROM approvals a JOIN messages m ON m.id = 'approval:' || a.id
         JOIN rooms r ON r.id = m.room_id WHERE r.name = ? GROUP BY a.status ORDER BY a.status`,
      )
      .all(REQUESTS_ROOM)
      .map((row) => ({ ...row }))
  const all = [
    { status: 'approved', n: 2 },
    { status: 'denied', n: 3 },
    { status: 'expired', n: 1 },
    { status: 'pending', n: 10 },
  ]
  seedSamples({ db, media, folder }, NOW)
  expect(byStatus()).toEqual(all)
  // An older data folder gets it once; a renamed room doesn't bring it back.
  db.sqlite.exec("DELETE FROM meta WHERE key = 'demo_samples_requests'")
  db.sqlite.prepare("UPDATE rooms SET name = 'Older' WHERE name = ?").run(REQUESTS_ROOM)
  seedSamples({ db, media, folder }, NOW + 60_000)
  expect(byStatus()).toEqual(all)
  seedSamples({ db, media, folder }, NOW + 120_000)
  expect(byStatus()).toEqual(all)
})

test('every kind is there as the real store keeps it, and every file can be read', async () => {
  seedSamples({ db, media, folder }, NOW)
  const all = parts()
  const text = all.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('\n')
  for (const language of 'typescript python bash json sql css html yaml diff mermaid'.split(' '))
    expect(text).toContain(`\`\`\`${language}\n`)
  for (const words of [
    '<script>window.sampleRan = true</script>',
    'onclick=',
    'This run was stopped.',
    'This run failed',
    'step 199',
  ])
    expect(text).toContain(words)
  expect(new Set(all.map((part) => part.kind))).toEqual(
    new Set(['approval', 'text', 'tool', 'plan', 'summary', 'document', 'workspace']),
  )
  const documents = all.flatMap((part) => (part.kind === 'document' ? [part] : []))
  expect(documents.length).toBeGreaterThan(5)
  for (const part of documents) expect(media.read(part.mediaId)?.bytes.length).toBe(part.size)
  for (const part of all)
    if (part.kind === 'workspace') expect(existsSync(join(folder, part.path))).toBe(true)
  expect(count("SELECT count(*) AS n FROM agent_questions WHERE status = 'pending'")).toBe(1)
})

test('live mode has no samples, whatever the environment says', () => {
  expect(loadConfig({ SCORE_MODE: 'fake' }).demoSamples).toBe(false)
  expect(loadConfig({ SCORE_MODE: 'fake', SCORE_DEMO_SAMPLES: '1' }).demoSamples).toBe(true)
  expect(loadConfig({ SCORE_MODE: 'live', SCORE_DEMO_SAMPLES: '1' }).demoSamples).toBe(false)
})

test('work to look at on Home: a chat that waits, one that failed and one at work, once', () => {
  expect(seedWorkStatus(db, NOW)).toBe(true)
  const { lines } = homeWork(db.sqlite, new Date(NOW).toISOString())
  expect(lines.map(({ name, kind, step, done, total }) => [name, kind, step, done, total])).toEqual(
    [
      ['Old events', 'asks', 'Delete what is too old', 1, 3],
      ['Weekly report', 'failed', 'Compare with the week before', 1, 3],
      ['Prices page', 'works', 'Add the questions', 2, 5],
    ],
  )
  expect(seedWorkStatus(db, NOW + 60_000)).toBe(false)
})
