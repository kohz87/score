import fc from 'fast-check'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { copiedWork } from '../../src/domain/hermes-copy/copied-work.ts'
import { hiddenHermesWork } from '../../src/domain/hermes-copy/copy-notes.ts'
import { mapTask, planLinks, taskKey } from '../../src/domain/hermes-copy/map-task.ts'
import type { HermesTask } from '../../src/domain/hermes-copy/types.ts'
import { getTask, parentsOf, readTaskRow } from '../../src/domain/score-tasks/rows.ts'
import { moveTask, patchTask } from '../../src/domain/score-tasks/store.ts'
import { taskWorld } from '../score/tasks-at-work-helpers.ts'
import { goBack, hermesTask, moveOver } from './copied-work-helpers.ts'

// RT.R7-5: Hermes' tasks, copied into Score.

let w: ReturnType<typeof taskWorld>
beforeAll(() => void (w = taskWorld()))
afterAll(() => w.close())
const wipe = () => {
  for (const table of [
    'score_task_activity',
    'score_task_links',
    'score_tasks',
    'task_projections',
  ])
    w.db.sqlite.exec(`DELETE FROM ${table}`)
  w.db.sqlite.exec('DELETE FROM command_intents; DELETE FROM hermes_copies')
}
beforeEach(wipe)

const move = (tasks: HermesTask[], agentId?: string) =>
  moveOver(w.db, w.tick(), { tasks }, agentId).tasks
const rowOf = (task: HermesTask) => {
  const found = w.db.sqlite
    .prepare('SELECT id FROM score_tasks WHERE origin_key = ?')
    .get(taskKey(task)) as { id: string } | undefined
  return found && readTaskRow(w.db.sqlite, found.id)!
}
const linesOf = (id: string) =>
  getTask(w.db.sqlite, id, w.tick())!.activity.map((line) => line.text)
const step = (id: string, how: Parameters<typeof moveTask>[2]) =>
  w.db.tx((sqlite) => moveTask(sqlite, id, how, w.tick(), { author: 'you' }))
const everything = () =>
  ['score_tasks', 'score_task_links', 'score_task_activity'].map((table) =>
    w.db.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all(),
  )

const STATUSES = ['todo', 'ready', 'scheduled', 'triage', 'blocked', 'review', 'done']
const words = fc.string({ maxLength: 12 })
const team = fc
  .array(
    fc.record({
      status: fc.constantFrom(...STATUSES, ...STATUSES, 'running', 'archived', 'dreaming'),
      assignee: fc.constantFrom('builder', 'builder', 'builder', null, 'reviewer'),
      note: fc.option(words, { nil: null }),
      title: words,
      body: words,
      comments: fc.array(fc.record({ author: fc.constantFrom('lead', 'score', ''), text: words }), {
        maxLength: 3,
      }),
      // Any task, itself and one that Hermes no longer lists included.
      waitsFor: fc.uniqueArray(fc.integer({ min: 0, max: 9 }), { maxLength: 4 }),
      left: fc.subarray(['tenant', 'priority']),
    }),
    { minLength: 1, maxLength: 8 },
  )
  .map((rows) =>
    rows.map(({ waitsFor, comments, ...row }, n): HermesTask =>
      hermesTask({
        ...row,
        id: `t${n}`,
        completedAt: row.status === 'done' ? '2026-10-02T08:00:00.000Z' : null,
        comments: comments.map((one, at) => ({ ...one, at: `2026-10-01T09:0${at}:00Z` })),
        waitsFor: waitsFor.map((to) => ({ board: 'main', id: `t${to}`, title: `Title ${to}` })),
      }),
    ),
  )

test('R7-5a: no copy is ready, running, parked or wanted; nothing starts; each can be done by a person; twice is once', async () => {
  const met = { copied: 0, left: 0, links: 0, lost: 0 }
  await fc.assert(
    fc.asyncProperty(team, async (tasks) => {
      wipe()
      const taken = move(tasks)
      for (const task of tasks) {
        const row = rowOf(task)
        const goes =
          STATUSES.includes(task.status) && (task.assignee === null || task.assignee === 'builder')
        expect(row !== undefined).toBe(goes)
        if (!row) {
          met.left += 1
          continue
        }
        met.copied += 1
        expect(['todo', 'blocked', 'review', 'done']).toContain(row.status)
        expect(row).toMatchObject({ wanted: false, origin: 'hermes', assignee: task.assignee })
        expect(taken).toContainEqual({ id: row.id, revision: row.revision })
        // What it waited for is a link, or is named.
        const linked = new Set(parentsOf(w.db.sqlite, row.id).map((parent) => parent.id))
        const said = `${row.body}\n${row.note ?? ''}`
        for (const parent of task.waitsFor) {
          const copy = rowOf(hermesTask(parent))
          const kept = copy !== undefined && linked.has(copy.id)
          met[kept ? 'links' : 'lost'] += 1
          if (!kept) expect(said).toContain(`Waited for “${parent.title}” in Hermes.`)
        }
        if (task.note?.trim()) expect(said).toContain(task.note.trim())
        const lines = linesOf(row.id)
        for (const { text } of task.comments) if (text.trim()) expect(lines).toContain(text)
      }
      await w.wake()
      expect([w.waiting(), w.running(), w.errors]).toEqual([[], [], []])
      // The same again, without a change in Hermes: not a row, line or number is different.
      const before = everything()
      goBack(w.db, w.tick())
      expect(move(tasks)).toEqual(expect.arrayContaining(taken))
      expect(everything()).toEqual(before)
      // Parents have the lower numbers: no circle, and a person can finish all of them in that order.
      for (const row of w.tasks()) {
        for (const parent of parentsOf(w.db.sqlite, row.id)) expect(parent.n).toBeLessThan(row.n)
        if (row.assignee === null)
          w.db.tx((sqlite) => patchTask(sqlite, row.id, { assignee: 'builder' }, w.tick()))
        if (row.status === 'todo') step(row.id, 'start')
        if (row.status === 'blocked') step(row.id, 'unblock')
        if (row.status === 'review') step(row.id, 'request_changes')
        if (row.status !== 'done') {
          expect(w.status(row.id)).toBe('ready')
          step(row.id, 'complete')
        }
      }
      expect(w.tasks().every((row) => row.status === 'done')).toBe(true)
    }),
    { numRuns: 100 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(30)
})

test('R7-5b: over changes in Hermes, work in Score and moves of two agents: one row each, a person’s work kept, nothing started', () => {
  const met = { refreshed: 0, kept: 0 }
  fc.assert(
    fc.property(
      fc.array(fc.tuple(team, fc.array(fc.nat(7), { maxLength: 2 }), fc.boolean()), {
        ...{ minLength: 2, maxLength: 4 },
      }),
      (rounds) => {
        wipe()
        const touched = new Map<string, { title: string; status: string }>()
        for (const [tasks, starts, other] of rounds) {
          const agent = other ? 'reviewer' : 'builder'
          move(tasks, agent)
          const keys = new Set(
            w.db.sqlite
              .prepare('SELECT origin_key FROM score_tasks')
              .all()
              .map((row) => row['origin_key']),
          )
          expect(keys.size).toBe(w.tasks().length)
          for (const row of w.tasks()) {
            const own = touched.get(row.id)
            if (own) {
              expect({ title: row.title, status: row.status }).toEqual(own)
              met.kept += 1
            } else {
              expect(row.wanted).toBe(false)
              if (row.revision > 2) met.refreshed += 1
            }
          }
          for (const task of tasks) {
            const row = rowOf(task)
            const goes = STATUSES.includes(task.status) && [null, agent].includes(task.assignee)
            if (row && goes && !touched.has(row.id) && row.status !== 'done')
              expect(row.status).toBe(
                ['ready', 'scheduled', 'triage'].includes(task.status) ||
                  (row.assignee === null && row.status !== task.status)
                  ? row.status
                  : task.status,
              )
          }
          goBack(w.db, w.tick(), agent)
          for (const n of starts) {
            const row = w.tasks()[n]
            if (!row?.assignee || row.status !== 'todo' || row.wanted) continue
            step(row.id, 'start')
          }
          for (const row of w.tasks())
            if (row.wanted) touched.set(row.id, { title: row.title, status: row.status })
        }
      },
    ),
    { numRuns: 60 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(20)
})

test('a copy goes on following Hermes when only the task it waits for was started', () => {
  const first = hermesTask({ id: 'first' })
  const waitsFor = [{ board: 'main', id: 'first', title: 'First' }]
  const second = hermesTask({ id: 'second', waitsFor })
  move([first, second])
  goBack(w.db, w.tick())
  step(rowOf(first)!.id, 'start')
  const next = hermesTask({ id: 'second', title: 'Another', waitsFor: [] })
  move([next])
  expect(rowOf(next)).toMatchObject({ title: 'Another' })
})

test('a copy goes on following Hermes when the task it waits for is done, or another one waits for it', () => {
  const first = hermesTask({ id: 'first' })
  const other = hermesTask({ id: 'other' })
  const waitsFor = [first, other].map(({ id }) => ({ board: 'main', id, title: id }))
  const second = hermesTask({ id: 'second', waitsFor })
  move([first, other, second])
  goBack(w.db, w.tick())
  step(rowOf(first)!.id, 'complete')
  // A task of the person's own that waits for two of the copies.
  w.create({ wanted: false, when: { after: [rowOf(second)!.id, rowOf(other)!.id] } })
  move([
    { ...other, title: 'Another' },
    { ...second, title: 'A third' },
  ])
  expect([rowOf(other)!.title, rowOf(second)!.title]).toEqual(['Another', 'A third'])
})

test('a copy nobody touched follows Hermes through every state', () => {
  const states = ['todo', 'blocked', 'review'] as const
  for (const from of states)
    for (const to of [...states, 'done'] as const) {
      wipe()
      const comments = [{ author: 'lead', at: '2026-10-01T09:00:00Z', text: 'First' }]
      move([hermesTask({ status: from, note: 'Old', comments })])
      goBack(w.db, w.tick())
      const completedAt = to === 'done' ? '2026-10-02T08:00:00.000Z' : null
      comments.push({ author: 'score', at: '2026-10-01T10:00:00Z', text: 'Second' })
      const next = hermesTask({ status: to, note: 'New', comments, title: 'Other', completedAt })
      move([next])
      const row = rowOf(next)!
      expect(row, `${from} to ${to}`).toMatchObject({
        ...{ status: to, wanted: false, title: 'Other', completed_at: completedAt },
      })
      expect(to === 'todo' ? row.body : row.note).toContain('New')
      expect(linesOf(row.id).filter((line) => /First|Second/.test(line))).toEqual([
        'Second',
        'First',
      ])
    }
})

test('work that somebody started in Score isn’t set off by a parent that got done in Hermes', async () => {
  const parent = hermesTask({ id: 'p' })
  const child = hermesTask({ id: 'c', waitsFor: [parent] })
  move([child, parent])
  step(rowOf(child)!.id, 'start')
  goBack(w.db, w.tick())
  move([{ ...parent, status: 'done', completedAt: '2026-10-02T08:00:00.000Z' }])
  expect([rowOf(parent)!.status, rowOf(child)!.status]).toEqual(['todo', 'todo'])
  await w.wake()
  expect([w.waiting(), w.running()]).toEqual([[], []])
})

test('hidden: after a move, a return, a second move, and once the person archived the copy', () => {
  const hidden = () => [...hiddenHermesWork(w.db.sqlite).tasks]
  const [here, running] = [hermesTask(), hermesTask({ id: 't2', status: 'running' })]
  move([here, running])
  expect(hidden()).toEqual(['t1'])
  goBack(w.db, w.tick())
  expect(hidden()).toEqual([])
  move([here])
  expect(hidden()).toEqual(['t1'])
  step(rowOf(here)!.id, 'archive')
  expect(hidden()).toEqual([])
  goBack(w.db, w.tick())
  move([{ ...here, title: 'New title' }])
  expect(rowOf(here)).toMatchObject({ status: 'archived', title: 'Write the notes' })
  expect(hidden()).toEqual([])
})

test('long texts: nothing is cut without a word', () => {
  const long = (n: number) => `${'word '.repeat(n / 5 - 1)}last.`
  const map = (change: Partial<HermesTask>) =>
    mapTask(hermesTask(change), { now: w.tick(), agentId: 'builder', linked: new Set() })
  const titled = map({ title: long(700) })
  expect(titled.task!.title.length).toBeLessThanOrEqual(500)
  expect(titled.task!.body).toBe(`${long(700)}\n\nAll of them.`)
  expect(titled.why).toContain('whole title')
  expect(map({ body: long(40_000) }).why).toContain('Only the first 32000 characters')
  expect(map({ status: 'blocked', note: long(5000) }).why).toContain('note was shortened')
  const comment = { author: 'lead', at: '2026-10-01T09:00:00Z', text: long(5000) }
  const talked = map({ comments: [comment] })
  expect(talked.result).toBe('copied')
  expect(talked.task!.comments.map((one) => one.text).join('')).toBe(comment.text)
  const many = map({ comments: Array.from({ length: 201 }, () => comment) })
  expect(many.why).toContain('newest 200 comments')
  expect(map({ status: 'running' })).toMatchObject({ result: 'left', blocker: true })
  expect(map({ status: 'dreaming' }).why).toContain('“dreaming”')
  expect(map({ status: 'ready', left: ['tenant'] }).why).toBe(
    'It waits until you start it. Not copied: tenant.',
  )
})

test('a chain of 5,000 tasks is put in order, and one waits for at most 20', () => {
  const chain = Array.from({ length: 5000 }, (_, n) =>
    hermesTask({ id: `t${n}`, waitsFor: [hermesTask({ id: `t${n + 1}` })] }),
  )
  const order = planLinks(chain, 'builder', new Set())
  expect([order[0]!.task.id, order.at(-1)!.linked]).toEqual(['t4999', ['hermes:main:t1']])
  const parents = chain.slice(0, 25).map((task) => ({ ...task, waitsFor: [] }))
  const [last] = planLinks(
    [hermesTask({ id: 'last', waitsFor: parents }), ...parents],
    'builder',
    new Set(),
  ).slice(-1)
  expect([last!.task.id, last!.linked.length]).toEqual(['last', 20])
})

test('a board’s name can’t make two tasks one', () => {
  expect(taskKey({ board: 'main', id: 't1' })).toBe('hermes:main:t1')
  expect(taskKey({ board: 'a:b', id: 'c' })).not.toBe(taskKey({ board: 'a', id: 'b:c' }))
})

test('to Codex nothing is copied; outside a transaction nothing is written', () => {
  const at = w.tick()
  const move = { id: 'x', agentId: 'builder', at, jobs: [], tasks: [hermesTask()] }
  expect(w.db.tx((sqlite) => copiedWork.copy(sqlite, { ...move, to: 'codex' })).tasks).toEqual([])
  expect(() => copiedWork.copy(w.db.sqlite, { ...move, to: 'score' })).toThrow('transaction')
  expect(w.tasks()).toEqual([])
})

test('200 tasks with five comments each: the time of a copy', () => {
  const text = 'A comment of a usual length, with a few words.'
  const comments = Array.from({ length: 5 }, () => ({
    author: 'lead',
    at: '2026-10-01T09:00:00Z',
    text,
  }))
  const tasks = Array.from({ length: 200 }, (_, n) => hermesTask({ id: `t${n}`, comments }))
  const start = performance.now()
  expect(move(tasks)).toHaveLength(200)
  console.log(`copy of 200 tasks: ${Math.round(performance.now() - start)} ms`)
  goBack(w.db, w.tick())
  const again = performance.now()
  move(tasks)
  console.log(`the same again: ${Math.round(performance.now() - again)} ms`)
})
