import type { SubagentRow } from '@score/contract'
import { expect, test } from 'vitest'
import { subagentRowsOf } from '../../src/domain/subagent-rows.ts'
import { allowMoreSubagents, changeJobSubagents, setCeiling } from '../../src/domain/subagents.ts'
import {
  admitChild,
  endChild,
  endHelpersOf,
  helperJob,
} from '../../src/runtimes/score/sub-agents/limits.ts'
import { copyOf, engineSuite, rows, turnFor } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { delegate, helpersWorld } from './sub-agents-helpers.ts'
import { nothingOpen, shell, step, type ToolsWorld } from './tools-loop-helpers.ts'

// RT.R4-8: the limits, cards and counts that Hermes' subagents have, for the helpers of a Score agent.

engineSuite()

const AT = '2026-12-23T00:00:00.000Z'
const jobOf = (db: ToolsWorld['db']) =>
  String(rows(db, "SELECT id FROM jobs WHERE room_id = 'direct-builder' AND is_default = 1")[0]!['id']) // prettier-ignore
const cardsOf = (db: ToolsWorld['db']): SubagentRow[] => subagentRowsOf(db.sqlite, jobOf(db))
const change = (db: ToolsWorld['db'], limits: Parameters<typeof changeJobSubagents>[2]) =>
  db.tx((sqlite) => changeJobSubagents(sqlite, jobOf(db), limits))
const used = (db: ToolsWorld['db']) =>
  rows(db, 'SELECT subagents_used AS n FROM jobs WHERE id = ?', jobOf(db))[0]!['n']
const goals = (n: number) => Array.from({ length: n }, (_, i) => `t${i + 1}`)

test('off for the agent or for the job: the model isn’t offered helpers, and a call gets no further than the gate', async () => {
  for (const off of ['agent', 'job'] as const) {
    const world = helpersWorld([step('', delegate(['one']))], {})
    const { db } = world
    if (off === 'agent') db.tx((sqlite) => setCeiling(sqlite, 'builder', { enabled: false }))
    else change(db, { enabled: false })
    await world.over(await world.start())
    const { request } = world.requests[0]!
    expect(request.tools.map(({ name }) => name)).not.toContain('delegate')
    expect(request.system).toContain('Subagents are off in this job: do the work yourself.')
    expect(world.answers()).toEqual([{ ok: false, text: 'There is no tool with this name.' }])
    expect([cardsOf(db), used(db)]).toEqual([[], 0])
  }
})

test('turned off between the offer and the call: refused with the sentence, and nothing starts', async () => {
  let off = () => undefined as void
  const world = helpersWorld([], {}, {
    script: (n) => {
      if (n > 1) return step('Then I do it.')
      off()
      return step('', delegate(['one', 'two']))
    },
  }) // prettier-ignore
  off = () => void change(world.db, { enabled: false })
  await world.over(await world.start())
  const last = world.provider.requests.at(-1)!.messages.at(-1)!
  // The gate's list is that of the request, so the runner has the last word.
  expect(last.parts).toMatchObject([
    { ok: false, text: 'Subagents are off in this job: do the work yourself.' },
  ])
  expect(cardsOf(world.db)).toEqual([])
})

test('a total of 1 with 5 tasks: one works, four are told why not; "Allow 3 more" counts for the next turn', async () => {
  const world = helpersWorld([step('', delegate(goals(5))), step('Good.')], {})
  const { db } = world
  change(db, { maxTotal: 1 })
  await world.over(await world.start())
  const { text } = world.answers()[0]!
  expect(text.split('\n\n')).toEqual([
    'Helper 1 (done): Done with t1.',
    ...[2, 3, 4, 5].map(
      (n) => `Helper ${n} (not started): this job has used all 1 of its subagents.`,
    ),
  ])
  expect([cardsOf(db).length, used(db)]).toEqual([1, 1])
  db.tx((sqlite) => allowMoreSubagents(sqlite, jobOf(db), 3))
  expect(rows(db, 'SELECT subagents_max_total AS n FROM jobs WHERE id = ?', jobOf(db))).toEqual([
    { n: 4 },
  ])
  const next = helpersWorld([step('', delegate(goals(5), 'd-2'))], {}, {
    made: { db, ingest: world.ingest },
  }) // prettier-ignore
  await next.over(await next.start('builder', 'more'))
  expect(cardsOf(db).map(({ state }) => state)).toEqual(['done', 'done', 'done', 'done'])
  expect(used(db)).toBe(4)
})

test('one at a time: while it waits for the person nobody works, so the turn’s time stands still', async () => {
  const world = helpersWorld([step('', delegate(['asks', 'later', 'last']))], {
    asks: [step('', shell('rm -rf a'))],
  })
  change(world.db, { maxConcurrent: 1 })
  const runId = await world.start()
  await world.until(() => world.pending().length === 1, 'the card')
  await tick(10)
  expect(cardsOf(world.db)).toMatchObject([{ goal: 'asks', state: 'running', waitingOnYou: true }])
  // Longer than a turn may work.
  world.clock.time += 50 * 60_000
  await tick(10)
  await world.answer(runId, 'once')
  await world.over(runId)
  expect(world.status(runId)).toBe('completed')
  expect(cardsOf(world.db).map(({ goal, state }) => [goal, state])).toEqual([
    ['asks', 'done'],
    ['later', 'done'],
    ['last', 'done'],
  ])
})

test('the card has the helper’s own cost and tokens, and a call without a price makes it unknown, never $0', async () => {
  const world = helpersWorld([step('', delegate(['known', 'free', 'unknown']))], {
    known: [step('', shell('ls')), step('Here.')],
    // Refused before it was answered, which costs nothing.
    free: [[{ fail: 'auth' }]],
    unknown: [
      [
        { event: { kind: 'text', text: 'Hm.' } },
        { event: { kind: 'finish', reason: 'stop', calls: [], usage: null, state: null } },
      ],
    ],
  })
  const runId = await world.start()
  await world.over(runId)
  const costs = Object.fromEntries(
    cardsOf(world.db).map(({ goal, costUsd, tokens, state }) => [goal, [state, costUsd, tokens]]),
  )
  expect(costs).toEqual({
    known: ['done', 0.5, 240],
    free: ['failed', 0, 0],
    unknown: ['done', null, null],
  })
  expect(rows(world.db, 'SELECT cost_usd FROM runs WHERE id = ?', runId)).toEqual([
    { cost_usd: null },
  ])
})

test('sixteen helpers: three events each, the ones that every open tab gets', async () => {
  const world = helpersWorld([step('', delegate(goals(16)))], {})
  await world.over(await world.start())
  const events = rows(
    world.db,
    "SELECT type, count(*) AS n FROM events WHERE type IN ('subagent.upserted', 'subagents.changed') GROUP BY type ORDER BY type",
  )
  expect(events).toEqual([
    { type: 'subagent.upserted', n: 32 },
    { type: 'subagents.changed', n: 16 },
  ])
  expect(cardsOf(world.db)).toHaveLength(16)
})

test('a server that stops with three helpers at work: their cards say failed at the next start, and the count stays', async () => {
  const world = helpersWorld([step('', delegate(goals(3)))], {
    t1: [step('', shell('hang'))],
    t2: [step('', shell('hang'))],
    t3: [step('', shell('rm -rf a'))],
  })
  await world.start()
  await world.until(() => world.starts().length === 2 && world.pending().length === 1)
  const disk = copyOf(world.db)
  expect(cardsOf(disk.db).map(({ state }) => state)).toEqual(['running', 'running', 'running'])
  const next = helpersWorld([], {}, { made: disk })
  await next.engine.recover()
  nothingOpen(disk.db)
  // What they cost was never added up, so it isn't known.
  expect(cardsOf(disk.db)).toMatchObject(
    Array.from({ length: 3 }, () => ({ state: 'failed', waitingOnYou: false, costUsd: null })),
  )
  expect(used(disk.db)).toBe(3)
  await world.engine.close()
})

test('R4-8b: the same helper admitted twice counts once, and its end is told once', () => {
  const { db } = copyOf()
  const child = { id: 'sa_1', jobId: jobOf(db), agentId: 'builder', goal: 'Look' }
  const [one, two] = [1, 2].map(() => db.tx((sqlite) => admitChild(sqlite, child, AT)))
  expect([one, two]).toMatchObject([{ start: true }, { start: true, drafts: [] }])
  expect(used(db)).toBe(1)
  const end = { state: 'done', usd: 0.5, tokens: 10 } as const
  expect(db.tx((sqlite) => endChild(sqlite, 'sa_1', end, AT))).toMatchObject([
    { type: 'subagent.upserted', data: { state: 'done', costUsd: 0.5, tokens: 10 } },
  ])
  expect(db.tx((sqlite) => endChild(sqlite, 'sa_1', end, AT))).toEqual([])
})

test('the end of a run ends its own cards, not those of another run of the agent in the job', () => {
  const { db } = copyOf()
  const { turnId } = turnFor(db)
  const insert = (id: string, turn: string | null) =>
    db.sqlite
      .prepare(
        `INSERT INTO runs (id, profile, origin, score_turn_id, session_id, status, started_at, updated_at, runtime)
         VALUES (?, 'builder', 'score', ?, 's', 'running', ?, ?, 'score')`,
      )
      .run(id, turn, AT, AT)
  insert('sr_1', turnId)
  insert('sr_2', turnFor(db).turnId)
  const jobId = helperJob(db.sqlite, turnId)!
  expect(jobId).toBe(jobOf(db))
  for (const [id, runId] of [
    ['sa_1', 'sr_1'],
    ['sa_2', 'sr_2'],
    ['sa_3', null],
  ] as const) {
    // prettier-ignore
    db.tx((sqlite) => admitChild(sqlite, { id, jobId, agentId: 'builder', goal: id }, AT))
    // The third has no session yet: the server stopped between its two writes.
    if (runId === null) continue
    db.sqlite
      .prepare(
        `INSERT INTO score_sessions (agent_id, session_id, room_id, job_id, created_at)
         VALUES ('builder', ?, 'direct-builder', ?, ?)`,
      )
      .run(id, jobId, AT)
    db.sqlite
      .prepare(
        `INSERT INTO score_entries (agent_id, session_id, seq, run_id, turn_id, role, parts, created_at)
         VALUES ('builder', ?, 1, ?, ?, 'user', '[{"kind":"text","text":"x"}]', ?)`,
      )
      .run(id, runId, turnId, AT)
  }
  db.tx((sqlite) => endHelpersOf(sqlite, { runId: 'sr_1', agentId: 'builder' }, AT))
  expect(cardsOf(db).map(({ id, state }) => [id, state])).toEqual([
    ['sa_1', 'failed'],
    ['sa_2', 'running'],
    ['sa_3', 'failed'],
  ])
})
