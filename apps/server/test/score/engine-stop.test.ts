import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn as realTurn } from '../../src/runtimes/score/loop.ts'
import type { RunTurn } from '../../src/runtimes/score/types.ts'
import {
  chatTexts,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  entriesOf,
  realClock,
  rows,
  runRow,
  simpleTurn,
  turnFor,
  USAGE,
} from './engine-helpers.ts'

engineSuite()

const say = (text: string): FakeStep => ({ event: { kind: 'text', text } })
const done: FakeStep = {
  event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null },
}
const agentId = 'builder'

test('stop before the first text', async () => {
  const made = copyOf()
  const { engine } = engineOn(made, { scripts: () => [{ hang: true }] })
  const { runId } = await engine.startRun(turnFor(made.db))
  await expect.poll(() => rows(made.db, 'SELECT outcome FROM model_calls')).toHaveLength(1)
  expect(await engine.stopRun({ agentId, runId })).toBe('stopped')
  expect(runRow(made.db, runId)).toMatchObject({
    status: 'cancelled',
    cost_usd: null,
    cost_kind: 'unknown',
  })
  expect(chatTexts(made.db, runId)).toEqual(['This run was stopped.'])
  expect(entriesOf(made.db, runId)).toEqual([['user', 'hello']])
})

test('stop while the call is being stored: it was never sent, so the run cost nothing', async () => {
  const made = copyOf()
  const { db } = made
  let stop: Promise<unknown> | undefined
  const own = engineOn(made, {
    runTurn: (spec, parts) =>
      realTurn(spec, {
        ...parts,
        store: {
          ...parts.store,
          beginCall: async (target) => {
            const n = await parts.store.beginCall(target)
            stop = own.engine.stopRun({ agentId, runId: spec.runId })
            return n
          },
        },
      }),
  })
  const { runId } = await own.engine.startRun(turnFor(db))
  const row = await ended(db, runId)
  expect(row).toMatchObject({ status: 'cancelled', cost_usd: 0, cost_kind: 'estimated' })
  expect(await stop).toBe('stopped')
  expect(rows(db, 'SELECT outcome, error_code FROM model_calls')).toEqual([
    { outcome: 'rejected', error_code: null },
  ])
  expect(own.provider.requests).toHaveLength(0)
})

test('stop in the middle keeps the shown text, and the next turn is told it', async () => {
  const made = copyOf()
  const { engine, provider } = engineOn(made, {
    scripts: (_, n) =>
      n === 1 ? [say('One two '), say('thr'), { hang: true }] : [say('Hi.'), done],
  })
  const { runId } = await engine.startRun(turnFor(made.db))
  await expect.poll(() => chatTexts(made.db, runId)).toEqual(['One two '])
  expect(await engine.stopRun({ agentId, runId })).toBe('stopped')
  expect(chatTexts(made.db, runId)).toEqual(['One two thr', 'This run was stopped.'])
  expect(entriesOf(made.db, runId).at(-1)).toEqual(['assistant', 'One two thr'])
  await ended(made.db, (await engine.startRun(turnFor(made.db))).runId)
  expect(JSON.stringify(provider.requests[1]!.messages)).toContain('One two thr')
})

test('stop after the end, of an unknown run and of another agent’s changes nothing', async () => {
  const made = copyOf()
  const { engine } = engineOn(made, { scripts: () => [say('Hi.'), done] })
  const { runId } = await engine.startRun(turnFor(made.db))
  const before = await ended(made.db, runId)
  for (const req of [
    { agentId, runId },
    { agentId, runId: 'sr_none' },
    { agentId: 'lead', runId },
  ])
    expect(await engine.stopRun(req)).toBe('not_running')
  expect(runRow(made.db, runId)).toEqual(before)
})

test('stop at the moment the reply is complete: the reply stays, and the answer says so', async () => {
  const made = copyOf()
  let stop: Promise<unknown> | undefined
  const runTurn: RunTurn = async (spec, parts) => {
    const end = await simpleTurn(spec, parts)
    stop = engine.stopRun({ agentId, runId: spec.runId })
    return end
  }
  const { engine } = engineOn(made, { runTurn, scripts: () => [say('Hi.'), done] })
  const { runId } = await engine.startRun(turnFor(made.db))
  expect(await ended(made.db, runId)).toMatchObject({ status: 'completed', cost_usd: 0.25 })
  expect(await stop).toBe('not_running')
  expect(chatTexts(made.db, runId)).toEqual(['Hi.'])
})

test('a turn that doesn’t listen is ended without it, and can write nothing afterwards', async () => {
  const made = copyOf()
  let late: Promise<unknown> | undefined
  const runTurn: RunTurn = async (spec, { store }) => {
    const n = await store.beginCall(spec.targets[0]!)
    await store.show('Hello there ')
    return new Promise((_, reject) => {
      spec.signal.addEventListener('abort', () => {
        late = realClock.sleep(200, new AbortController().signal).then(async () => {
          await expect(store.commitStep(n, { text: 'late', usage: USAGE })).rejects.toThrow()
          await expect(store.beginCall(spec.targets[0]!)).rejects.toThrow()
          reject(new Error('too late'))
        })
      })
    })
  }
  const clock = {
    ...realClock,
    sleep: (ms: number, signal: AbortSignal) => realClock.sleep(Math.min(ms, 20), signal),
  }
  const { engine } = engineOn(made, { runTurn, clock })
  const { runId } = await engine.startRun(turnFor(made.db))
  await expect.poll(() => chatTexts(made.db, runId)).toHaveLength(1)
  expect(await engine.stopRun({ agentId, runId })).toBe('stopped')
  const before = runRow(made.db, runId)
  await late
  expect(runRow(made.db, runId)).toEqual(before)
  expect(rows(made.db, 'SELECT outcome FROM model_calls')).toEqual([{ outcome: 'cancelled' }])
})

test('close ends every turn as interrupted before it resolves, and takes no new one', async () => {
  const made = copyOf()
  const { engine } = engineOn(made, { scripts: () => [say('One '), { hang: true }] })
  const { runId } = await engine.startRun(turnFor(made.db))
  await expect.poll(() => chatTexts(made.db, runId)).toHaveLength(1)
  const admitting = engine.startRun(turnFor(made.db, 'lead'))
  await engine.close()
  for (const id of [runId, (await admitting).runId])
    expect(runRow(made.db, id)).toMatchObject({ status: 'interrupted' })
  expect(chatTexts(made.db, runId).at(-1)).toBe('Score restarted while I was answering.')
  await expect(engine.startRun(turnFor(made.db, 'reviewer'))).rejects.toMatchObject({ status: 503 })
  expect(engine.hasPlace()).toBe(false)
})

test('a message edited while its turn is admitted ends as cancelled, without a call', async () => {
  const made = copyOf()
  const { engine, provider } = engineOn(made)
  const turn = turnFor(made.db)
  made.db.sqlite
    .prepare("UPDATE message_runs SET state = 'failed' WHERE turn_id = ?")
    .run(turn.turnId)
  const { runId } = await engine.startRun(turn)
  expect(await ended(made.db, runId)).toMatchObject({ status: 'cancelled', cost_usd: 0 })
  expect(provider.requests).toHaveLength(0)
})

test('an end that can’t be stored at once is stored later, and Stop ends one that never was', async () => {
  const made = copyOf()
  const { db } = made
  const clock = { ...realClock, sleep: () => Promise.resolve() }
  const { engine, errors } = engineOn(made, { clock, scripts: () => [say('Hi.'), done] })
  db.sqlite.exec(
    "CREATE TRIGGER broken BEFORE UPDATE OF status ON runs WHEN NEW.status != 'running' BEGIN SELECT RAISE(ABORT, 'disk'); END",
  )
  const { runId } = await engine.startRun(turnFor(db))
  await expect.poll(() => errors.length).toBe(4)
  expect(runRow(db, runId)).toMatchObject({ status: 'running' })
  expect(await engine.stopRun({ agentId, runId })).toBe('unconfirmed')
  db.sqlite.exec('DROP TRIGGER broken')
  expect(await engine.stopRun({ agentId, runId })).toBe('stopped')
  expect(entriesOf(db, runId)).toHaveLength(2)
})
