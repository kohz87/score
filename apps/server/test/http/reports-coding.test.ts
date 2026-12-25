import { AgentHistoryPageSchema, JourneySchema, ReportsSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { reconcileAgents } from '../../src/domain/agents.ts'
import {
  addSearchTokens,
  codingUseOfRuns,
  keepCodingTokens,
} from '../../src/domain/coding-tokens.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { storeAgent, storeRun } from '../engines/engines-helpers.ts'
import { row } from '../prices/prices-helpers.ts'
import {
  coding,
  db,
  ingest,
  request,
  setupCodingRuntime,
} from '../runtimes/coding-runtime-helpers.ts'

// RT.U1-36: coding agents and the tasks of Score's own board, through the routes.

setupCodingRuntime()

const now = () => new Date().toISOString()
const today = () => now().slice(0, 10)

function used(id: string, model: string | null, cached: number | null) {
  storeRun(db, id, 'coder', 'codex')
  db.sqlite
    .prepare(
      "UPDATE runs SET status = 'completed', started_at = ?, ended_at = ?, cost_usd = 3 WHERE id = ?",
    )
    .run(now(), now(), id)
  const cacheWrite = cached === null ? null : 0
  keepCodingTokens(db.sqlite, id, {
    costUsd: null,
    counts: [{ model, input: 1_000_000, cached, cacheWrite, output: 100_000 }],
  })
}

test('a run costs its tokens at the API price of its model, in the report, its days, its file and the list of runs', async () => {
  storeAgent(db, 'coder', 'codex')
  used('exact', 'made-up-large', 500_000)
  used('unknown', 'made-up-large', null)
  used('unnamed', null, 0)
  const unpriced = ReportsSchema.parse(
    (await request('GET', '/api/reports?range=today&tz=UTC')).json(),
  )
  expect(unpriced.codingAgents).toMatchObject({ usd: null, noPrice: [{ runs: 2 }, { runs: 1 }] })
  expect(unpriced.byModel).toBeUndefined()

  // A price that comes later also prices the runs before it.
  const rows = [{ ...row({ cacheWriteUsd: null }), held: false }]
  createPriceStore(db).saveList('models.dev', 'one', { ok: true, rows }, now())
  const report = ReportsSchema.parse(
    (await request('GET', '/api/reports?range=today&tz=UTC')).json(),
  )
  // 0.5 M at $2, 0.5 M at $0.20 and 0.1 M out at $8; the other's million may all have been at $2.
  const usd = 1 + 0.1 + 0.8 + (2 + 0.8)
  const amount = { usd, atMost: true }
  expect(report.codingAgents).toEqual({
    ...amount,
    rows: [
      {
        ...{ ...amount, agentId: 'coder', runtime: 'codex', runs: 3 },
        ...{ tokensIn: 3_000_000, tokensCached: 500_000, tokensOut: 300_000 },
      },
    ],
    noPrice: [{ model: null, runs: 1 }],
  })
  expect(report.trend.at(-1)).toMatchObject({ codingUsd: usd, codingAtMost: true })
  expect(report.byModel).toEqual([
    { model: 'made-up-large', spendUsd: usd, atApiPrices: true, atMost: true },
  ])
  const mine = report.byAgent.find(({ agentId }) => agentId === 'coder')
  expect(mine).toMatchObject({ spendUsd: null, runtime: 'codex', runs: 3 })
  expect(report.totals.spendUsd ?? 0).toBe(0)

  const file = (await request('GET', '/api/reports/export.csv?range=today&tz=UTC')).body
  expect(file).toMatch(/,codex,3000000,500000,300000,4\.70,yes\r\n/)

  const { items } = AgentHistoryPageSchema.parse(
    (await request('GET', '/api/agents/coder/history')).json(),
  )
  expect(Object.fromEntries(items.map((item) => [item.runId, item.apiPrice]))).toEqual({
    exact: { usd: 1.9 },
    unknown: { usd: 2.8, atMost: true },
    unnamed: { usd: null },
  })
})

test('finished tasks of Score’s own board are in the report and the journey, once', async () => {
  const count = async () =>
    ReportsSchema.parse((await request('GET', '/api/reports?range=today&tz=UTC')).json()).totals
      .tasksFinished
  const before = await count()
  storeAgent(db, 'coder', 'codex')
  await reconcileAgents(ingest, await coding.details())
  const { task } = db.tx((sqlite) =>
    createTask(
      sqlite,
      { title: 'Own task', createdBy: 'you', origin: 'person', assignee: 'coder', wanted: false },
      now(),
    ),
  )
  expect(await count()).toBe(before)
  db.sqlite
    .prepare("UPDATE score_tasks SET status = 'done', completed_at = ? WHERE id = ?")
    .run(now(), task.id)
  expect(await count()).toBe(before + 1)
  const url = `/api/reports/journey?from=${today()}&to=${today()}&tz=UTC`
  const { agents } = JourneySchema.parse((await request('GET', url)).json())
  const done = agents.flatMap(({ events }) => events).filter(({ ref }) => ref === task.id)
  expect(done).toMatchObject([{ kind: 'task_done', label: 'Own task' }])
})

test('the context meter shows no tokens of a coding agent, whose program never says how full its context is', async () => {
  storeAgent(db, 'coder', 'claude-code')
  const turn = (id: string, costUsd: number, input: number) => {
    storeRun(db, id, 'coder', 'claude-code')
    db.sqlite
      .prepare(
        "UPDATE runs SET session_id = 's', status = 'completed', input_tokens = ?, output_tokens = 5, cost_usd = ? WHERE id = ?",
      )
      .run(input, costUsd / 2, id)
    keepCodingTokens(db.sqlite, id, { costUsd })
  }
  turn('one', 0.25, 90_000)
  turn('two', 0.5, 95_000)
  const context = (await request('GET', '/api/agents/coder/context')).json()
  // The cost is the session's.
  expect(context).toMatchObject({ tokens: null, costUsd: 0.5 })
})

test('what a Score agent searched through Codex counts there, apart from its own runs, prices and cache (RT.R3-30)', async () => {
  storeRun(db, 'searched', 'scout', 'score')
  storeRun(db, 'other', 'scout', 'score')
  db.sqlite
    .prepare("UPDATE runs SET status = 'completed', started_at = ?, ended_at = ?, cost_usd = 3")
    .run(now(), now())
  const said = { model: null, input: 1000, cached: 900, cacheWrite: 0, output: 10 }
  addSearchTokens(db.sqlite, 'searched', said)
  addSearchTokens(db.sqlite, 'searched', said)
  // A run that is gone keeps nothing, and breaks nothing.
  addSearchTokens(db.sqlite, 'gone', said)
  const report = ReportsSchema.parse(
    (await request('GET', '/api/reports?range=today&tz=UTC')).json(),
  )
  expect(report.codingAgents).toEqual({
    usd: null,
    rows: [
      {
        ...{ usd: null, agentId: 'scout', runtime: 'codex', runs: 1 },
        ...{ tokensIn: 2000, tokensCached: 1800, tokensOut: 20 },
      },
    ],
    noPrice: [{ model: null, runs: 1 }],
  })
  // Its own money and its engine stay as they are, and the share read from the cache isn't that of its own model.
  const mine = report.byAgent.find(({ agentId }) => agentId === 'scout')
  expect(mine).toMatchObject({ spendUsd: 6, runtime: 'score', runs: 2 })
  expect(JSON.stringify(mine)).not.toContain('0.9')
  expect(codingUseOfRuns(db.sqlite, ['searched'])).toEqual(new Map())
})
