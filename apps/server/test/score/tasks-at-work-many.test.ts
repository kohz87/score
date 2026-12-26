import { afterEach, beforeEach, expect, test } from 'vitest'
import { TOLD_LINE } from '../../src/domain/score-tasks/last-line.ts'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { hermesStandIn, withOwnWork } from '../engines/own-work-helpers.ts'
import { taskWorld, TEAM, type TaskWorld } from './tasks-at-work-helpers.ts'

// Review R45 B, 1 and 7: many ready tasks, one that goes wrong, a call that is edited while it waits, and an agent that ends
// without a word.

let w: TaskWorld
beforeEach(() => void (w = taskWorld()))
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const statusOf = (id: string) =>
  w.db.sqlite.prepare('SELECT status FROM score_tasks WHERE id = ?').get(id)!['status']
const ownPort = () => withOwnWork(hermesStandIn([], []).port, { db: w.db, ingest: w.ingest })
const busyChat = () => w.db.tx((sqlite) => createJob(sqlite, 'team', 'By hand', w.tick())).job.id
const free = (jobId: string) => {
  w.db.sqlite.prepare("UPDATE jobs SET state = 'closed' WHERE id = ?").run(jobId)
  // As `http/one-job.ts` does when a job ends, before anybody woke the tasks.
  w.next('team')
}

test('a task that can’t be started holds up no other, not even the next one of its agent', async () => {
  const [bad, next, other, unreadable, after] = [
    'builder',
    'builder',
    'reviewer',
    'designer',
    'designer',
  ].map((assignee) => w.create({ assignee }).id) as [string, string, string, string, string]
  w.db.sqlite.exec(`CREATE TRIGGER broken BEFORE UPDATE ON score_tasks
    WHEN NEW.id = '${bad}' AND NEW.status = 'running' BEGIN SELECT RAISE(ABORT, 'Broken.'); END`)
  // No agent has this id, so the row can't be read at all.
  w.db.sqlite.prepare("UPDATE score_tasks SET assignee = '' WHERE id = ?").run(unreadable)
  await w.wake()
  expect([bad, next, other, unreadable, after].map(statusOf)).toEqual([
    ...['ready', 'running', 'running', 'ready', 'running'],
  ])
  expect(w.errors.splice(0)).toHaveLength(2)
  // Nothing of the broken one was kept.
  expect(w.openings(1)).toBe(0)
})

test('2,000 ready tasks for a busy chat: one call for each agent waits, and a wake that changes nothing writes nothing', async () => {
  const jobId = busyChat()
  for (let i = 0; i < 2000; i += 1)
    w.create({ title: `Task ${i}`, roomId: 'team', assignee: TEAM[i % 3]! })
  await w.wake()
  expect(w.waiting().map((row) => w.task(row.trigger_id).n)).toEqual([1, 2, 3])
  const changes = () => w.db.sqlite.prepare('SELECT total_changes() AS n').get()!['n']
  const before = changes()
  const from = performance.now()
  for (let i = 0; i < 5; i += 1) await w.wake()
  const ms = (performance.now() - from) / 5
  expect(changes()).toBe(before)
  console.info(`A wake with 2,000 ready tasks: ${ms.toFixed(1)} ms`)
  expect(ms).toBeLessThan(500)
  free(jobId)
  await w.wake()
  expect(w.running().map((task) => task.n)).toEqual([1])
}, 60_000)

test('while many tasks are handled, everything else in the server gets its turn', async () => {
  const ids = Array.from({ length: 80 }, () => w.create().id)
  w.facts.mayStart = () => 'It has no key.'
  let turns = 0
  let over = false
  const other = () => {
    turns += 1
    if (!over) setImmediate(other)
  }
  setImmediate(other)
  await w.wake()
  over = true
  expect(new Set(ids.map(statusOf))).toEqual(new Set(['blocked']))
  expect(turns).toBeGreaterThanOrEqual(3)
})

test('edited while it waits: it starts with the new words, also when nobody woke the tasks', async () => {
  const port = ownPort()
  const jobId = busyChat()
  const { id } = w.create({ roomId: 'team', body: 'Old words' })
  await w.wake()
  const { created_at } = w.db.sqlite.prepare('SELECT * FROM room_queue').get()!
  await port.patchTask(id, { title: 'New name', body: 'New words' })
  expect(w.db.sqlite.prepare('SELECT title, created_at FROM room_queue').all()).toEqual([
    { title: 'New name', created_at },
  ])
  free(jobId)
  const { input } = w.h.pending()[0]!
  expect(input).toMatch(/^New name\n\nNew words\n\nThis is task T-1\. When your work ends, call/)
})

test('given to another agent while it waits: the call goes, and comes back with that one’s own end', async () => {
  const port = ownPort()
  w.facts.hasTools = (agentId) => agentId === 'builder'
  const jobId = busyChat()
  const { id } = w.create({ roomId: 'team' })
  await w.wake()
  await port.patchTask(id, { assignee: 'reviewer' })
  expect(w.waiting()).toEqual([])
  await w.wake()
  expect(w.waiting()).toMatchObject([
    { trigger_id: id, opening: expect.stringContaining(TOLD_LINE) as string },
  ])
  free(jobId)
  expect(w.h.pending()).toMatchObject([{ agent_id: 'reviewer' }])
})

test.each([
  ['had the tools and used neither: a person looks first', true, 'todo'],
  ['has no such tools and left out the line: a person looks first', false, 'todo'],
] as const)('a step of a plan whose agent %s', async (_, tools, next) => {
  w.facts.hasTools = () => tools
  const first = w.create({ origin: 'plan', roomId: 'team', body: 'When it is done, call me.' }).id
  const second = w.create({ origin: 'plan', dependsOn: [first] }).id
  await w.wake()
  // What the agent has by now doesn't count: it was told at the start.
  w.facts.hasTools = () => !tools
  w.end(w.dispatch()[0]!, 'completed', 'I made a start.')
  await w.wake()
  expect([w.status(first), w.task(first).note]).toEqual(['blocked', 'I made a start.'])
  expect(w.status(second)).toBe(next)
  w.act(first, 'complete')
  await w.wake()
  expect(w.status(second)).toBe('running')
})
