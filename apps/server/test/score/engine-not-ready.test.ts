import { afterEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { retryReply } from '../../src/domain/message-runs.ts'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { enginePort, type ScoreEngine } from '../../src/engines/registry.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { copyOf, engineOn, engineSuite, rows, turnFor, USAGE } from './engine-helpers.ts'

engineSuite()
let dispatcher: RoutingDispatcher | undefined
afterEach(async () => {
  await dispatcher?.close()
})

const scripts = (): FakeStep[] => [
  { event: { kind: 'text', text: 'Hi.' } },
  { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
]
const setState = (db: ScoreDb, state: string) =>
  db.sqlite
    .prepare(
      `INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES ('builder', ?, ?)
       ON CONFLICT (agent_id) DO UPDATE SET state = excluded.state`,
    )
    .run('00000000-0000-4000-8000-000000000001', state)
const texts = (db: ScoreDb) =>
  rows(db, 'SELECT author_kind, parts FROM messages WHERE deleted_at IS NULL ORDER BY rowid').map(
    (row) => [
      row['author_kind'],
      ...(JSON.parse(String(row['parts'])) as { text: string }[]).map((part) => part.text),
    ],
  )
const NOT_READY = 'This agent isn’t ready for new work yet. Try again in a moment.'

test('an agent that stops being ready as its turn starts: the message stays, with the sentence why, and can be tried again', async () => {
  const made = copyOf()
  const { db, ingest } = made
  const { engine } = engineOn(made, { scripts })
  // The dispatcher has chosen the turn already when the agent stops being ready.
  let first = true
  const score: ScoreEngine = {
    ...engine,
    startRun: (req) => {
      if (first) setState(db, 'needs_attention')
      first = false
      return engine.startRun(req)
    },
  }
  const errors: unknown[] = []
  dispatcher = new RoutingDispatcher(db, ingest, enginePort({ port: {}, db, score }), (e) =>
    errors.push(e),
  )
  const { turnId } = turnFor(db)
  await dispatcher.dispatch()
  expect(texts(db)).toEqual([
    ['you', 'hello'],
    ['agent', NOT_READY],
  ])
  expect(rows(db, 'SELECT id FROM runs')).toEqual([])

  const again = () =>
    ingest.submit({
      source: 'test',
      identity: `retry-${Math.random()}`,
      apply: ({ sqlite, now }) => {
        retryReply(sqlite, 'direct-builder', `reply:${turnId}`, 'again', now)
        return []
      },
    })
  await expect(again()).rejects.toMatchObject({ status: 409 })
  setState(db, 'ready')
  await again()
  await dispatcher.dispatch()
  await expect.poll(() => texts(db).at(-1)).toEqual(['agent', 'Hi.'])
  expect(texts(db)).toHaveLength(3)
  expect(errors).toEqual([])
})

test('a turn that waits for an agent that is not ready is kept, and answered once it is', async () => {
  const made = copyOf()
  const { db, ingest } = made
  const { engine } = engineOn(made, { scripts })
  dispatcher = new RoutingDispatcher(
    db,
    ingest,
    enginePort({ port: {}, db, score: engine }),
    () => {},
  )
  turnFor(db)
  setState(db, 'setting_up')
  await dispatcher.dispatch()
  expect(texts(db)).toEqual([['you', 'hello']])
  setState(db, 'ready')
  await dispatcher.dispatch()
  await expect.poll(() => texts(db).at(-1)).toEqual(['agent', 'Hi.'])
})
