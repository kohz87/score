import { TaskDetailSchema } from '@score/contract'
import { beforeEach, expect, test } from 'vitest'
import { migrate, type ScoreDb } from '../../../src/db/index.ts'
import { deriveBriefEvents } from '../../../src/domain/brief-events.ts'
import { linkTasks } from '../../../src/domain/brief-links.ts'
import { taskAction } from '../../../src/domain/score-tasks/actions.ts'
import { getTask, listTasks, nextReady } from '../../../src/domain/score-tasks/rows.ts'
import type { TaskMove } from '../../../src/domain/score-tasks/states.ts'
import {
  commentTask,
  createTask,
  moveTask,
  noteWork,
  patchTask,
  unwantTask,
  type MoveFacts,
  type TaskChange,
} from '../../../src/domain/score-tasks/store.ts'
import { readProjectedTask } from '../../../src/domain/tasks.ts'
import { createIngest } from '../../../src/hub/ingest.ts'
import { insertRow, migrationDir, open } from '../../db-helpers.ts'
import { at, make, person, statusOf } from './helpers.ts'

let db: ScoreDb
beforeEach(() => {
  db = open()
  migrate(db, migrationDir)
})
const move = (id: string, what: TaskMove, second = 1, facts: MoveFacts = {}) =>
  db.tx((sqlite) => moveTask(sqlite, id, what, at(second), facts))
const patch = (id: string, change: TaskChange) =>
  db.tx((sqlite) => patchTask(sqlite, id, change, at(1)).task)
const work = { jobId: 'job', messageId: 'message' }
const run = (id: string, second = 1) => move(id, 'begin', second, { work })
const status = (id: string) => statusOf(db.sqlite, id)

test('twenty creates at once with one key make one task; another body with that key is refused', async () => {
  const ingest = createIngest(db)
  const create = (title: string, i: number) => {
    let id = ''
    return ingest
      .submit({
        source: 'score-tasks',
        identity: `create:${title}:${i}`,
        apply({ sqlite, now }) {
          const made = createTask(sqlite, { ...person, title, key: 'plan:m1:0' }, now)
          id = made.task.id
          return made.drafts
        },
      })
      .then(() => id)
  }
  const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => create('Write it', i)))
  expect(new Set(ids).size).toBe(1)
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM score_tasks').get()).toEqual({ n: 1 })
  expect(
    db.sqlite.prepare("SELECT count(*) AS n FROM events WHERE type = 'task.upserted'").get(),
  ).toEqual({ n: 1 })
  await expect(create('Something else', 0)).rejects.toMatchObject({
    status: 409,
    code: 'idempotency_conflict',
  })
  // The task has moved on since: the same create is still the same create.
  patch(ids[0]!, { title: 'Renamed' })
  expect(await create('Write it', 99)).toBe(ids[0])
  await ingest.close()
})

test('hostile titles and bodies', () => {
  expect(make(db, { title: 'x'.repeat(500) }).title).toHaveLength(500)
  for (const title of ['', '   ', '\n\t\u00a0 ']) expect(() => make(db, { title })).toThrow('title')
  for (const title of ['a\0b', 'x'.repeat(1001)])
    expect(() => make(db, { title })).toThrow('That title can’t be used.')
  // Redaction can make a text longer, and a cut must not split a character in two.
  const long = make(db, { title: `${'password=ab '.repeat(76)}${'😀'.repeat(40)}` })
  expect(long.title.length).toBeLessThanOrEqual(1000)
  expect(long.title).not.toContain('=ab')
  expect(long.title.isWellFormed()).toBe(true)

  const body = Array.from({ length: 1000 }, (_, i) => `- [${i % 2 ? 'x' : ' '}] step ${i}`)
  const list = make(db, { body: body.join('\n') })
  expect(list.steps).toHaveLength(1000)
  expect(TaskDetailSchema.parse(readProjectedTask(db.sqlite, list.id))).toEqual(list)
  const [first] = list.steps
  const ticked = patch(list.id, { steps: [{ ...first!, done: true }, ...list.steps.slice(1)] })
  expect(ticked.body.split('\n').slice(0, 2)).toEqual(['- [x] step 0', '- [x] step 1'])
  expect(() => make(db, { body: 'x'.repeat(32_001) })).toThrow()

  const secret = `sk-${'a1B2c3D4'.repeat(5)}`
  const told = make(db, { title: `Use ${secret}`, body: `Key: ${secret}` })
  db.tx((sqlite) => commentTask(sqlite, told.id, `It is ${secret}`, 'you', at(1)))
  for (const table of ['score_tasks', 'score_task_activity', 'task_projections'])
    expect(JSON.stringify(db.sqlite.prepare(`SELECT * FROM ${table}`).all())).not.toContain(secret)
  expect(() => make(db, { roomId: 'nowhere' })).toThrow('Couldn’t find that room.')
  expect(() => make(db, { assignee: undefined, wanted: true })).toThrow('Choose who')
})

test('a task waits for others, and is let go when the last one is done', () => {
  const [a, b] = [make(db, { title: 'A' }), make(db, { title: 'B' })]
  const c = make(db, { wanted: true, dependsOn: [a.id, b.id] })
  expect(c).toMatchObject({ hermesStatus: 'todo', badge: { label: 'Starts after T-1, T-2' } })
  expect(readProjectedTask(db.sqlite, a.id)!.blocks).toEqual([c.id])
  move(a.id, 'complete')
  expect(getTask(db.sqlite, c.id, at(1))!.badge!.label).toBe('Starts after T-2')
  const { drafts } = move(b.id, 'complete')
  expect(drafts.filter((d) => d.type === 'task.upserted').map((d) => d.data.id)).toEqual([
    b.id,
    c.id,
  ])
  expect(nextReady(db.sqlite, [])).toEqual([c.id])
  expect(
    listTasks(db.sqlite, {}, at(1)).filter((task) => task.hermesStatus === 'ready'),
  ).toHaveLength(1)
  // Done and then put away is still done for the others.
  move(b.id, 'archive')
  expect(status(c.id)).toBe('ready')
})

test('a task that is archived undone blocks who wanted it, and lets the others go', () => {
  const a = make(db)
  const wanted = make(db, { wanted: true, dependsOn: [a.id] })
  const parked = make(db, { wanted: true, dependsOn: [a.id] })
  const idle = make(db, { dependsOn: [a.id] })
  move(parked.id, 'park')
  move(a.id, 'archive')
  for (const id of [wanted.id, parked.id])
    expect(getTask(db.sqlite, id, at(1))).toMatchObject({
      hermesStatus: 'blocked',
      column: 'needs_you',
      note: 'T-1 was archived. Start this one without it, or choose when it starts.',
      dependsOn: [],
    })
  expect(status(idle.id)).toBe('todo')
  move(wanted.id, 'unblock')
  expect(getTask(db.sqlite, wanted.id, at(1))).toMatchObject({ hermesStatus: 'ready', note: null })
  move(idle.id, 'start')
  expect(status(idle.id)).toBe('ready')
})

test('done as asked is Done, for a step of a plan and any other; only who wants to check it looks first', () => {
  const plan = { origin: 'plan' as const, wanted: true }
  const first = make(db, plan)
  const last = make(db, { ...plan, dependsOn: [first.id], check: true })
  run(first.id)
  move(first.id, 'finish', 61, { text: 'Written.', author: 'builder', outcome: 'done' })
  expect(getTask(db.sqlite, first.id, at(900))).toMatchObject({
    hermesStatus: 'done',
    note: 'Written.',
    elapsedSec: 60,
    completedAt: at(61),
  })
  expect(status(last.id)).toBe('ready')
  run(last.id, 70)
  move(last.id, 'finish', 80, { outcome: 'done' })
  expect(status(last.id)).toBe('review')
  // The person looks at it an hour later: that hour wasn't work.
  move(last.id, 'complete', 3700)
  expect(getTask(db.sqlite, last.id, at(3700))!.elapsedSec).toBe(10)
  const alone = make(db, { wanted: true })
  make(db, { dependsOn: [alone.id] })
  run(alone.id)
  move(alone.id, 'finish')
  expect(status(alone.id), 'nobody said that it is done').toBe('blocked')
})

test('a try keeps its job, message, run and answer, and the next one starts clean', () => {
  const { id } = make(db, { wanted: true, body: '- [x] one\n- [ ] two' })
  expect(() => move(id, 'begin')).toThrow('its job and opening message')
  expect(run(id).task).toMatchObject({ column: 'working', progress: 0.5, runIds: [] })
  db.tx((sqlite) => noteWork(sqlite, id, { runId: 'run-1' }, at(2)))
  db.tx((sqlite) => noteWork(sqlite, id, { answer: { result: 'ok' } }, at(3)))
  const row = () =>
    db.sqlite.prepare('SELECT run_id, answer, tries, wanted FROM score_tasks WHERE id = ?').get(id)
  expect(row()).toEqual({ run_id: 'run-1', answer: '{"result":"ok"}', tries: 1, wanted: 1 })
  expect(getTask(db.sqlite, id, at(4))!.runIds).toEqual(['run-1'])
  expect(() => patch(id, { assignee: 'reviewer' })).toThrow('Stop the run first.')
  expect(patch(id, { title: 'New words' }).title).toBe('New words')
  expect(() => patch(id, { dependsOn: [make(db).id] })).toThrow('Stop the run first.')
  move(id, 'fail', 5, { text: 'You stopped this.' })
  expect(getTask(db.sqlite, id, at(6))).toMatchObject({
    hermesStatus: 'blocked',
    note: 'You stopped this.',
  })
  expect(() => db.tx((sqlite) => noteWork(sqlite, id, { runId: 'late' }, at(7)))).toThrow('isn’t')
  move(id, 'unblock')
  run(id)
  expect(row()).toEqual({ run_id: null, answer: null, tries: 2, wanted: 1 })
})

test('the actions of today, with today’s answers and refusals in words', () => {
  const { id } = make(db)
  const act = (action: Parameters<typeof taskAction>[1]['action'], text?: string) =>
    db.tx((sqlite) => taskAction(sqlite, { taskId: id, action, text }, at(1)).answer)
  expect(act('schedule', 'Paused from Score')).toEqual({
    taskId: id,
    action: 'schedule',
    hermesStatus: 'scheduled',
  })
  // Resume of a task nobody has started.
  expect(act('unblock').hermesStatus).toBe('todo')
  expect(() => act('unblock')).toThrow('This task isn’t blocked.')
  expect(act('start').hermesStatus).toBe('ready')
  expect(act('start').hermesStatus).toBe('ready')
  expect(act('block', 'Wait for the text').hermesStatus).toBe('blocked')
  const before = db.sqlite.prepare('SELECT status, note, wanted FROM score_tasks').get()
  expect(act('comment', 'Soon').hermesStatus).toBe('blocked')
  expect(db.sqlite.prepare('SELECT status, note, wanted FROM score_tasks').get()).toEqual(before)
  expect(getTask(db.sqlite, id, at(1))!.activity[0]).toEqual({
    at: at(1),
    agentId: 'you',
    text: 'Soon',
  })
  expect(act('request_review').hermesStatus).toBe('review')
  expect(act('request_changes', 'Shorter').hermesStatus).toBe('ready')
  run(id)
  for (const action of ['complete', 'block', 'archive', 'request_review'] as const)
    expect(() => act(action)).toThrow('Stop the run first.')
  move(id, 'finish')
  expect(act('complete').hermesStatus).toBe('done')
  expect(() => act('complete')).toThrow(
    expect.objectContaining({ status: 409, message: 'This task is already done.' }),
  )
  expect(act('archive').hermesStatus).toBe('archived')
  expect(() => act('start')).toThrow('This task is archived.')
  expect(() => act('comment', ' ')).toThrow('Write something')
  expect(() =>
    db.tx((sqlite) => taskAction(sqlite, { taskId: 'st_none', action: 'start' }, at(1))),
  ).toThrow('Couldn’t find that task.')
})

test('a call skipped in "Next up" isn’t wanted any more, also while the task is parked', () => {
  const { id } = make(db, { wanted: true })
  const skip = () => db.tx((sqlite) => unwantTask(sqlite, id, at(1)))
  skip()
  expect(status(id)).toBe('todo')
  expect(skip().drafts).toEqual([])
  move(id, 'start')
  move(id, 'park')
  skip()
  expect(status(id)).toBe('scheduled')
  move(id, 'unpark')
  expect(status(id)).toBe('todo')
})

test('limits of links and activity', () => {
  const ids = Array.from({ length: 21 }, () => make(db).id)
  expect(() => make(db, { dependsOn: ids })).toThrow('at most 20')
  const all = make(db, { dependsOn: ids.slice(0, 20) })
  expect(all.dependsOn).toHaveLength(20)
  for (const other of ['t_1', 'st_none'])
    expect(() => make(db, { dependsOn: [other] })).toThrow('Couldn’t find a task')
  move(ids[20]!, 'archive')
  expect(() => make(db, { dependsOn: [ids[20]!] })).toThrow('T-21 is archived.')

  db.tx((sqlite) => {
    for (let i = 0; i < 210; i++)
      commentTask(sqlite, all.id, `${i} ${'x'.repeat(2100)}`, 'reviewer', at(i))
  })
  const { activity } = getTask(db.sqlite, all.id, at(300))!
  expect(activity).toHaveLength(200)
  expect(activity[0]!.text).toMatch(/^209 /)
  expect(activity[0]!.text).toHaveLength(2000)
  expect(
    db.sqlite
      .prepare('SELECT count(*) AS n FROM score_task_activity WHERE task_id = ?')
      .get(all.id),
  ).toEqual({ n: 211 })
})

test('the list: rooms, agents, columns and archived ones', () => {
  insertRow(db.sqlite, 'rooms', {
    id: 'room',
    name: 'room',
    kind: 'room',
    members: '["builder"]',
    created_at: at(0),
    updated_at: at(0),
  })
  const a = make(db, { roomId: 'room' })
  const b = make(db, { assignee: 'reviewer', wanted: true })
  const gone = make(db)
  move(gone.id, 'archive')
  move(b.id, 'block')
  const list = (filter: Parameters<typeof listTasks>[1]) =>
    listTasks(db.sqlite, filter, at(1)).map((task) => task.id)
  expect(new Set(list({}))).toEqual(new Set([a.id, b.id]))
  expect(list({ includeArchived: true })).toHaveLength(3)
  expect(list({ room: 'room' })).toEqual([a.id])
  expect(list({ agent: 'reviewer' })).toEqual([b.id])
  expect(list({ needsYou: true })).toEqual([b.id])
  expect(list({ column: 'planned' })).toEqual([a.id])
})

// `fixed-bugs-1` #43 on Score's side: the link comes after the tasks, or a task after the link.
test('a task that waits for a task of a brief joins that brief, whichever came first', async () => {
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  const ingest = createIngest(db, { deriveEvents: deriveBriefEvents })
  db.sqlite.exec(
    `INSERT INTO briefs (id, room_id, title, started_at, started_by) VALUES ('b', 'room', 'B', '${at(0)}', 'you')`,
  )
  const first = make(db)
  const early = make(db, { dependsOn: [first.id] })
  let late = ''
  await ingest.submit({
    source: 'test',
    identity: 'link',
    apply({ sqlite, now }) {
      linkTasks(sqlite, 'b', [{ taskId: first.id, origin: 'plan' }], now)
      return []
    },
  })
  await ingest.submit({
    source: 'test',
    identity: 'late',
    apply({ sqlite, now }) {
      const made = createTask(sqlite, { ...person, title: 'Late', dependsOn: [first.id] }, now)
      late = made.task.id
      return made.drafts
    },
  })
  const linked = db.sqlite.prepare('SELECT task_id AS id FROM brief_tasks').all()
  expect(new Set(linked.map((row) => row['id']))).toEqual(new Set([first.id, early.id, late]))
  await ingest.close()
})
