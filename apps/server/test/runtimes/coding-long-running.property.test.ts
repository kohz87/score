import type { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import { migrate } from '../../src/db/index.ts'
import { chatRunning, noteSeen } from '../../src/runtimes/coding/long-work/running.ts'
import { WorkState } from '../../src/runtimes/coding/long-work/work-state.ts'
import { saveWork } from '../../src/runtimes/coding/long-work/work-store.ts'
import { migrationDir, open, type Row } from '../db-helpers.ts'

// Decision 246: whatever order the program's news comes in, "Running now" has one true line for each, and nothing runs in it once its
// turn is over.

const time = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 1_000).toISOString()
type End = 'completed' | 'failed' | 'killed'
const STATE = { completed: 'done', failed: 'failed', killed: 'stopped' } as const
interface Task {
  id: string
  command: boolean
  end: End | null
}

const started = ({ id, command }: Task) => ({
  ...{ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: `toolu_${id}` },
  ...{ description: `do ${id}`, task_type: command ? 'local_bash' : 'local_agent' },
  ...(command ? { is_backgrounded: true } : {}),
})
const progress = ({ id }: Task) => ({
  ...{ type: 'system', subtype: 'task_progress', task_id: id, description: `Reading ${id}` },
  usage: { total_tokens: 10, tool_uses: 1, duration_ms: 5 },
})
const updated = ({ id, end }: Task) => ({
  ...{ type: 'system', subtype: 'task_updated', task_id: id, patch: { status: end } },
})
const told = ({ id, end }: Task) => ({
  ...{ type: 'system', subtype: 'task_notification', task_id: id, tool_use_id: `toolu_${id}` },
  ...{ status: end === 'killed' ? 'stopped' : end, output_file: '/nowhere', summary: 'over' },
})
const listed = (tasks: Task[]) => ({
  ...{ type: 'system', subtype: 'background_tasks_changed' },
  tasks: tasks.map(({ id, command }) => ({
    ...{ task_id: id, description: `do ${id}` },
    task_type: command ? 'local_bash' : 'local_agent',
  })),
})

const tasksArb = fc
  .array(
    fc.record({
      command: fc.boolean(),
      end: fc.constantFrom<(End | null)[]>('completed', 'failed', 'killed', null),
    }),
    { minLength: 1, maxLength: 5 },
  )
  .map((all) => all.map((one, n): Task => ({ ...one, id: `t${n}` })))
/** Every record of the tasks, some twice, in any order. */
const newsArb = tasksArb.chain((tasks) => {
  const each = tasks.flatMap((task) => [
    ...[started(task), progress(task)],
    ...(task.end ? [updated(task), told(task)] : []),
  ])
  return fc
    .tuple(
      fc.shuffledSubarray(each, { minLength: each.length }),
      // A second beginning of an own agent is no repetition: it works once more.
      fc.array(fc.constantFrom(...each.filter((one) => one.subtype !== 'task_started'))),
    )
    .map(([all, again]) => ({ tasks, news: [...all, ...again] }))
})

let sqlite: DatabaseSync
/** A row of the real table; what the test doesn't say is filled in. */
function put(table: string, row: Row): void {
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all()
  const full: Row = { ...row }
  for (const { name, type, notnull, dflt_value: preset } of columns)
    if (notnull === 1 && preset === null && !(String(name) in full))
      full[String(name)] = type === 'INTEGER' ? 0 : '-'
  const names = Object.keys(full)
  sqlite
    .prepare(
      `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    )
    .run(...Object.values(full))
}
beforeEach(() => {
  const db = open()
  migrate(db, migrationDir)
  sqlite = db.sqlite
  sqlite.exec('PRAGMA foreign_keys = OFF; PRAGMA ignore_check_constraints = ON')
})
function turn(runId: string, jobId: string, n = 0): void {
  put('runs', { id: runId, status: 'running', started_at: time(n) })
  put('message_runs', {
    ...{ run_id: runId, turn_id: `turn-${runId}`, message_id: `m-${runId}` },
    ...{ agent_id: 'lead', job_id: jobId, room_id: 'room', state: 'active' },
  })
}
const end = (runId: string, n: number) =>
  sqlite
    .prepare("UPDATE runs SET status = 'completed', ended_at = ? WHERE id = ?")
    .run(time(n), runId)
const clean = () => sqlite.exec('DELETE FROM coding_work_seen; DELETE FROM coding_work; DELETE FROM message_runs; DELETE FROM runs') // prettier-ignore

test('any order of beginning, news and end: one true line for each, the oldest first', () => {
  fc.assert(
    fc.property(newsArb, ({ tasks, news }) => {
      clean()
      turn('run', 'job')
      const work = new WorkState('run')
      const over = new Set<string>()
      news.forEach((record, n) => {
        work.record(record, time(n))
        saveWork(sqlite, work.value(time(n)))
        const { items, over: ended } = chatRunning(sqlite, 'job', time(n), undefined, true)
        // What was said to be over never runs again.
        for (const one of ended) over.add(one.id)
        for (const one of items) if (one.state === 'running') expect(over).not.toContain(one.id)
      })
      const { items, over: ended } = chatRunning(sqlite, 'job', time(99), undefined, true)
      const state = (of: typeof items) => Object.fromEntries(of.map((one) => [one.id, one.state]))
      const truth = (fits: (task: Task) => boolean) =>
        Object.fromEntries(
          tasks.filter(fits).map(({ id, end: how }) => [id, how ? STATE[how] : 'running']),
        )
      expect(items).toHaveLength(new Set(items.map((one) => one.id)).size)
      expect(state(items)).toEqual(truth((task) => task.end === null || task.end === 'failed'))
      expect(state(ended)).toEqual(truth((task) => task.end !== null))
      expect(items.map((one) => one.startedAt)).toEqual(items.map((one) => one.startedAt).sort())
    }),
    { numRuns: 60 },
  )
})

test('once the turn is over nothing runs, also when Score was away and nobody wrote it down', () => {
  fc.assert(
    fc.property(newsArb, fc.nat(30), fc.boolean(), ({ news }, cut, away) => {
      clean()
      turn('run', 'job')
      const work = new WorkState('run')
      news.slice(0, cut).forEach((record, n) => work.record(record, time(n)))
      if (!away) work.end(time(50))
      saveWork(sqlite, work.value(time(50)))
      end('run', 60)
      const { turns, items, over } = chatRunning(sqlite, 'job', time(99), () => true, true)
      expect(turns).toEqual([])
      expect([...items, ...over].filter((one) => one.state === 'running')).toEqual([])
      expect([...items, ...over].filter((one) => one.canStop || one.only)).toEqual([])
      expect(items.every((one) => one.state === 'failed')).toBe(true)
      expect(over.every((one) => one.endedAt !== null)).toBe(true)
    }),
    { numRuns: 60 },
  )
})

test('only what the program lists as open can be ended alone', () => {
  fc.assert(
    fc.property(tasksArb, fc.array(fc.nat(4)), (tasks, picks) => {
      const work = new WorkState('run')
      for (const task of tasks) work.record(started(task), time(0))
      const open = tasks.filter((_, n) => picks.includes(n))
      work.record(listed(open), time(1))
      for (const { id } of tasks) expect(work.canStop(id)).toBe(open.some((one) => one.id === id))
      work.end(time(2))
      for (const { id } of tasks) expect(work.canStop(id)).toBe(false)
    }),
  )
})

test('an own agent that was given more to do works again, can be stopped, and may fail once more', () => {
  const agent: Task = { id: 'a', command: false, end: 'failed' }
  clean()
  turn('run', 'job')
  const work = new WorkState('run')
  const now = (n: number) => {
    saveWork(sqlite, work.value(time(n)))
    return chatRunning(sqlite, 'job', time(n), (_, id) => work.canStop(id)).items
  }
  // The list may name it before or after its beginning.
  for (const [n, news] of [
    [listed([agent]), started(agent)],
    [started(agent), listed([agent])],
  ].entries()) {
    for (const record of news) work.record(record, time(n * 10))
    expect(now(n * 10)).toMatchObject([{ id: 'a', state: 'running', canStop: true }])
    work.record(told(agent), time(n * 10 + 1))
    work.record(listed([]), time(n * 10 + 1))
    expect(now(n * 10 + 1)).toMatchObject([{ id: 'a', state: 'failed', canStop: false }])
    noteSeen(sqlite, 'run', 'a', time(n * 10 + 2))
    expect(now(n * 10 + 2)).toEqual([])
  }
})

test('a list that comes late, and names what is over, changes nothing', () => {
  fc.assert(
    fc.property(tasksArb, (all) => {
      const tasks = all.filter((task) => task.end !== null)
      const work = new WorkState('run')
      for (const task of tasks) for (const one of [started(task), told(task)]) work.record(one, time(0)) // prettier-ignore
      const before = work.value(time(1))
      work.record(listed(tasks), time(1))
      expect(work.value(time(1))).toEqual(before)
      work.record(listed([]), time(1))
      expect(work.value(time(1))).toEqual(before)
    }),
  )
})

test('of more failures than a turn tells of, the missing ones are counted until they were opened', () => {
  clean()
  turn('run', 'job')
  const work = new WorkState('run')
  const save = () => saveWork(sqlite, work.value(time(99)))
  const fail = (n: number, command: boolean) => {
    const task: Task = { id: `${command ? 'c' : 'a'}${n}`, command, end: 'failed' }
    for (const one of [started(task), told(task)]) work.record(one, time(n))
  }
  fail(0, true)
  save()
  noteSeen(sqlite, 'run', 'c0', time(0))
  for (let n = 1; n <= 60; n += 1) for (const command of [true, false]) fail(n, command)
  save()
  // 120 weren't opened: 50 of each kind have room.
  expect(chatRunning(sqlite, 'job', time(99))).toMatchObject({ itemsLeft: 20 })
  // Its window was open when it lost its place.
  noteSeen(sqlite, 'run', 'c1', time(99))
  const { items, itemsLeft } = chatRunning(sqlite, 'job', time(99))
  expect([items.length, itemsLeft]).toEqual([100, 19])
})

test('what runs and an unopened failure stay in the list, however much is over after them', () => {
  fc.assert(
    fc.property(fc.boolean(), fc.integer({ min: 50, max: 620 }), (command, many) => {
      clean()
      turn('run', 'job')
      const work = new WorkState('run')
      const dev: Task = { id: 'dev', command, end: null }
      const bad: Task = { id: 'bad', command, end: 'failed' }
      for (const record of [started(dev), started(bad), told(bad)]) work.record(record, time(0))
      for (let n = 0; n < many; n += 1) {
        const task: Task = { id: `c${n}`, command, end: 'completed' }
        work.record(started(task), time(n))
        work.record(told(task), time(n))
      }
      saveWork(sqlite, work.value(time(many)))
      // Later turns too, more than are looked through for what is over.
      for (let n = 1; n <= 25; n += 1) {
        turn(`later${n}`, 'job', n)
        saveWork(sqlite, new WorkState(`later${n}`).value(time(n)))
        end(`later${n}`, n)
      }
      const ids = () => chatRunning(sqlite, 'job', time(many)).items.map((one) => one.id)
      expect(ids().sort()).toEqual(['bad', 'dev'])
      end('run', many)
      expect(ids()).toEqual(['bad'])
      noteSeen(sqlite, 'run', 'bad', time(many))
      expect(ids()).toEqual([])
    }),
    { numRuns: 8 },
  )
})

test('an open chat reads what is at work or has just ended; the rest of the newest 20 turns only when asked', () => {
  clean()
  for (let n = 0; n < 400; n += 1) {
    turn(`r${n}`, 'job', n)
    const work = new WorkState(`r${n}`)
    for (let i = 0; i < 5; i += 1) {
      const task: Task = { id: `c${i}`, command: true, end: 'completed' }
      work.record({ ...started(task), description: 'word '.repeat(90) }, time(n))
      work.record(told(task), time(n))
    }
    saveWork(sqlite, work.value(time(n)))
    if (n < 399) end(`r${n}`, n)
  }
  const later = chatRunning(sqlite, 'job', time(1_000))
  expect(later).toMatchObject({ turns: [{ runId: 'r399' }], items: [], over: [] })
  expect(JSON.stringify(later).length).toBeLessThan(1_000)
  // Who saw it run is told how it ended.
  const just = chatRunning(sqlite, 'job', time(400)).over
  expect(just.length).toBeGreaterThan(0)
  expect(just.every((one) => one.endedAt! >= time(340))).toBe(true)
  const { over } = chatRunning(sqlite, 'job', time(1_000), undefined, true)
  expect(over).toHaveLength(100)
  expect(new Set(over.map((one) => one.runId)).size).toBe(20)
  expect(over[0]!.runId).toBe('r399')
})

const call = (id: string, command: string, description: string) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: {
    content: [
      {
        ...{ type: 'tool_use', id, name: 'Bash' },
        input: { command, description, run_in_background: true },
      },
    ],
  },
})

test('a command is known by its call, whatever the model says about it, also beside one just like it', () => {
  const words = fc.constantFrom('pnpm test', 'sleep 305', 'Wait in the background')
  const both = fc.array(fc.record({ command: words, description: words }), {
    ...{ minLength: 2, maxLength: 4 },
  })
  fc.assert(
    fc.property(both, fc.nat(3), (all, pick) => {
      const work = new WorkState('run')
      const tasks = all.map(({ description }, n) => ({
        ...{ task_id: `t${n}`, task_type: 'local_bash', description },
      }))
      all.forEach(({ command, description }, n) => {
        work.record(call(`toolu_t${n}`, command, description), time(n))
        // The list comes first, and has only the description.
        const list = { type: 'system', subtype: 'background_tasks_changed' }
        work.record({ ...list, tasks: tasks.slice(0, n + 1) }, time(n))
        const start = started({ id: `t${n}`, command: true, end: null })
        work.record({ ...start, description }, time(n))
      })
      const ended = `t${pick % all.length}`
      work.record(told({ id: ended, command: true, end: 'killed' }), time(9))
      expect(work.value(time(9)).commands.map(({ id, text, state }) => [id, text, state])).toEqual(
        expect.arrayContaining(
          all.map(({ command }, n) => [
            ...[`t${n}`, command, `t${n}` === ended ? 'stopped' : 'running'],
          ]),
        ),
      )
    }),
  )
})

test('a failure stays until its output was opened, and only a failure waits for that', () => {
  turn('run', 'job')
  const work = new WorkState('run')
  const tasks: Task[] = [
    { id: 'bad', command: true, end: 'failed' },
    { id: 'good', command: true, end: 'completed' },
    { id: 'open', command: false, end: null },
  ]
  for (const task of tasks) work.record(started(task), time(0))
  for (const task of tasks) if (task.end) work.record(told(task), time(1))
  saveWork(sqlite, work.value(time(1)))
  const ids = () => chatRunning(sqlite, 'job', time(2)).items.map((one) => one.id)
  expect(ids()).toEqual(['bad', 'open'])
  expect(noteSeen(sqlite, 'run', 'good', time(3))).toEqual([])
  expect(noteSeen(sqlite, 'run', 'open', time(3))).toEqual([])
  expect(noteSeen(sqlite, 'nobody', 'bad', time(3))).toEqual([])
  expect(noteSeen(sqlite, 'run', 'bad', time(3))).toMatchObject([{ type: 'long-work.changed' }])
  // Told once; a second look says nothing new.
  expect(noteSeen(sqlite, 'run', 'bad', time(4))).toEqual([])
  expect(ids()).toEqual(['open'])
  expect(chatRunning(sqlite, 'job', time(5)).over.map((one) => one.id)).toContain('bad')
  // It goes with its turn.
  sqlite.exec('PRAGMA foreign_keys = ON')
  sqlite.prepare("DELETE FROM coding_work WHERE run_id = 'run'").run()
  expect(sqlite.prepare('SELECT count(*) AS n FROM coding_work_seen').get()).toEqual({ n: 0 })
})

test('whichever outputs are opened, exactly the failures nobody opened stay', () => {
  fc.assert(
    fc.property(tasksArb, fc.array(fc.nat(6)), (tasks, opened) => {
      clean()
      turn('run', 'job')
      const work = new WorkState('run')
      for (const task of tasks) work.record(started(task), time(0))
      for (const task of tasks) if (task.end) work.record(told(task), time(1))
      saveWork(sqlite, work.value(time(1)))
      for (const n of opened) noteSeen(sqlite, 'run', `t${n}`, time(2))
      const left = tasks.filter(
        ({ end: how }, n) => how === null || (how === 'failed' && !opened.includes(n)),
      )
      expect(chatRunning(sqlite, 'job', time(3)).items.map((one) => one.id)).toEqual(
        left.map(({ id }) => id),
      )
    }),
    { numRuns: 60 },
  )
})

test('"only this" is said of one alone, while the turn itself is done', () => {
  turn('run', 'job')
  const work = new WorkState('run')
  const only = (state: string, ...open: string[]) => {
    work.record({ type: 'system', subtype: 'session_state_changed', state }, time(3))
    work.record(listed(open.map((id) => ({ id, command: true, end: null }))), time(3))
    saveWork(sqlite, work.value(time(3)))
    return chatRunning(sqlite, 'job', time(4))
      .items.filter((one) => one.only)
      .map((one) => one.id)
  }
  expect(only('idle', 'a', 'b')).toEqual([])
  expect(only('running', 'a')).toEqual([])
  expect(only('idle', 'a')).toEqual(['a'])
})

test('a chat has its own turns and those of its goals, and no others', () => {
  for (const [run, job] of [
    ['own', 'job'],
    ['goal', 'goal-job'],
    ['other', 'other-job'],
  ] as const) {
    turn(run, job)
    const work = new WorkState(run)
    work.record(started({ id: run, command: true, end: null }), time(0))
    saveWork(sqlite, work.value(time(0)))
  }
  put('goal_rooms', { job_id: 'goal-job', chat_job_id: 'job' })
  const { items, turns } = chatRunning(sqlite, 'job', time(1))
  expect(items.map((one) => one.id).sort()).toEqual(['goal', 'own'])
  expect(turns.map((one) => one.runId).sort()).toEqual(['goal', 'own'])
})

test('what an own agent did can be read, without keys, and never its file', () => {
  const work = new WorkState('run')
  const task: Task = { id: 'a', command: false, end: 'completed' }
  work.record(started(task), time(0))
  work.record(progress(task), time(1))
  work.record(progress(task), time(1))
  const key = `sk-ant-api03-${'a1B2'.repeat(20)}`
  // A colour in the middle doesn't hide it.
  const summary = `Found it. ${key.slice(0, 20)}\x1b[31m${key.slice(20)}`
  work.record({ ...told(task), summary }, time(2))
  const { text } = work.agentOutput('a')!
  expect(text).toMatch(/^Reading a\nFound it\. /)
  expect(text).not.toContain('a1B2a1B2')
  expect(text).not.toContain('\x1b')
  expect(work.agentOutput('nobody')).toBeNull()
})
