import fc from 'fast-check'
import { expect, test } from 'vitest'
import { HttpError } from '../../src/errors.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { Places } from '../../src/runtimes/score/places.ts'
import type { RunTurn } from '../../src/runtimes/score/types.ts'
import {
  AGENTS,
  AT,
  chatTexts,
  closeAll,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  entriesOf,
  rows,
  runRow,
  turnFor,
  USAGE,
} from './engine-helpers.ts'

engineSuite()

const say = (text: string): FakeStep => ({ event: { kind: 'text', text } })
const done: FakeStep = {
  event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null },
}
const refusal = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (error: unknown) => error,
  )
  expect(error).toBeInstanceOf(HttpError)
  return error as HttpError
}

test('a turn ends in the chat with text, tokens and cost, and the next one gets it once', async () => {
  const made = copyOf()
  const { db } = made
  const { engine, provider, errors } = engineOn(made, {
    scripts: () => [
      { event: { kind: 'thinking', text: 'Let me see.' } },
      say('Good '),
      say('day.'),
      done,
    ],
  })
  const { runId } = await engine.startRun(turnFor(db))
  expect(runId).toMatch(/^sr_/)
  expect(await ended(db, runId)).toMatchObject({
    status: 'completed',
    runtime: 'score',
    origin: 'score',
    input_tokens: 100,
    output_tokens: 20,
    cost_usd: 0.25,
    cost_kind: 'reported',
    output: 'Good day.',
    error: null,
  })
  expect(chatTexts(db, runId)).toEqual(['Good day.'])
  expect(rows(db, 'SELECT text FROM run_thinking')).toEqual([{ text: 'Let me see.' }])
  expect(entriesOf(db, runId)).toEqual([
    ['user', 'hello'],
    ['assistant', 'Good day.'],
  ])
  const next = await engine.startRun(turnFor(db, 'builder', 'and now?'))
  await ended(db, next.runId)
  expect(provider.requests[1]!.messages.map(({ parts }) => parts)).toEqual([
    [{ kind: 'text', text: 'hello' }],
    [{ kind: 'text', text: 'Good day.' }],
    [{ kind: 'text', text: 'and now?' }],
  ])
  expect(errors).toEqual([])
})

test('a turn without a reply is not told again, and its sentence is in the chat only', async () => {
  const made = copyOf()
  const { db } = made
  const { engine, provider } = engineOn(made, {
    scripts: (_, n) => (n === 1 ? [{ fail: 'rate_limit' }] : [say('Hi.'), done]),
  })
  const first = await engine.startRun(turnFor(db, 'builder', 'first'))
  expect(await ended(db, first.runId)).toMatchObject({
    status: 'failed',
    cost_usd: 0,
    cost_kind: 'estimated',
  })
  expect(chatTexts(db, first.runId)).toEqual([expect.stringMatching(/^The provider is too busy/)])
  expect(entriesOf(db, first.runId)).toEqual([['user', 'first']])
  const second = await engine.startRun(turnFor(db, 'builder', 'second'))
  await ended(db, second.runId)
  expect(provider.requests[1]!.messages).toHaveLength(1)
})

test('left-out turns get a line in the chat, not in the transcript', async () => {
  const made = copyOf()
  const { db } = made
  const runTurn: RunTurn = async (spec, { store }) => {
    const n = await store.beginCall(spec.targets[0]!)
    await store.show('Hi.')
    await store.commitStep(n, { text: 'Hi.', usage: USAGE })
    return { status: 'completed', code: null, leftOutTurns: 12 }
  }
  const { runId } = await engineOn(made, { runTurn }).engine.startRun(turnFor(db))
  await ended(db, runId)
  expect(chatTexts(db, runId)).toEqual([
    'Hi.',
    'The 12 oldest turns were left out: this chat is longer than the model can read.',
  ])
  expect(entriesOf(db, runId).at(-1)).toEqual(['assistant', 'Hi.'])
})

test('the model asked for wins, with the provider of the profile, and the fallbacks follow', async () => {
  const made = copyOf()
  const { db } = made
  db.sqlite
    .prepare(`UPDATE agent_profiles SET fallbacks = '[{"providerId":"example","model":"small"}]'`)
    .run()
  let targets: unknown
  const runTurn: RunTurn = (spec) => {
    targets = spec.targets
    return Promise.resolve({ status: 'failed', code: 'no_key', leftOutTurns: 0 })
  }
  const { engine } = engineOn(made, { runTurn, windowOf: () => 8000 })
  const { runId } = await engine.startRun({ ...turnFor(db), model: 'other' })
  await ended(db, runId)
  expect(targets).toEqual([
    { providerId: 'example', model: 'other', windowTokens: 8000 },
    { providerId: 'example', model: 'small', windowTokens: 8000 },
  ])
})

test('9 turns and 8 places: the ninth waits, also over a restart, and the same turn runs once', async () => {
  const made = copyOf()
  const { db } = made
  db.sqlite
    .prepare(
      "INSERT INTO jobs (id, room_id, title, session_scheme, created_at, updated_at) VALUES ('extra', 'direct-lead', 'x', 'job', ?, ?)",
    )
    .run(AT, AT)
  const { engine } = engineOn(made, { scripts: () => [say('Wait '), { hang: true }] })
  const turns = Array.from({ length: 9 }, (_, i) => turnFor(db, AGENTS[i % 4]))
  const same = await Promise.all([engine.startRun(turns[0]!), engine.startRun(turns[0]!)])
  expect(same[0]).toEqual(same[1])
  for (const turn of turns.slice(1, 8)) await engine.startRun(turn)
  expect(engine.hasPlace()).toBe(false)
  expect(await refusal(engine.startRun(turns[8]!))).toMatchObject({ status: 429, code: 'no_place' })
  // A turn that has a run needs no place.
  expect(await engine.startRun(turns[0]!)).toEqual(same[0])
  const ninth = 'SELECT state, run_id FROM message_runs WHERE turn_id = ?'
  expect(rows(db, ninth, turns[8]!.turnId)).toEqual([{ state: 'pending', run_id: null }])
  const after = copyOf(db)
  await engine.close()
  const second = engineOn(after, { scripts: () => [say('Hi.'), done] })
  await second.engine.recover()
  expect(second.engine.hasPlace()).toBe(true)
  const { runId } = await second.engine.startRun(turns[8]!)
  expect(await ended(after.db, runId)).toMatchObject({ status: 'completed' })
  expect(rows(after.db, 'SELECT status, count(*) AS n FROM runs GROUP BY status')).toEqual([
    { status: 'completed', n: 1 },
    { status: 'interrupted', n: 8 },
  ])
  expect(await second.engine.startRun(turns[0]!)).toEqual(same[0])
})

test('a turn that can’t be taken is refused in words, and leaves no run and no place taken', async () => {
  const made = copyOf()
  const { db } = made
  let held: string | null = 'Score holds all work.'
  const { engine } = engineOn(made, { frozen: () => held })
  const turn = turnFor(db)
  expect(await refusal(engine.startRun(turn))).toMatchObject({
    status: 422,
    details: { notice: held },
  })
  held = null
  db.sqlite
    .prepare(
      "INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES ('builder', '00000000-0000-4000-8000-000000000000', 'needs_attention')",
    )
    .run()
  expect(await refusal(engine.startRun(turn))).toMatchObject({
    status: 422,
    code: 'agent_not_ready',
  })
  db.sqlite.prepare('DELETE FROM agent_lifecycle').run()
  db.sqlite.prepare("UPDATE agent_profiles SET removed_at = ? WHERE id = 'builder'").run(AT)
  expect(await refusal(engine.startRun(turn))).toMatchObject({ status: 422, code: 'agent_removed' })
  expect(rows(db, 'SELECT id FROM runs')).toEqual([])
})

test('an admission that can’t be stored gives its place back and can be sent again', async () => {
  const made = copyOf()
  const { db } = made
  const { engine } = engineOn(made, { scripts: () => [say('Hi.'), done] })
  db.sqlite.exec(
    "CREATE TRIGGER broken BEFORE INSERT ON score_entries BEGIN SELECT RAISE(ABORT, 'disk'); END",
  )
  const turn = turnFor(db)
  for (let i = 0; i < 9; i++) await expect(engine.startRun(turn)).rejects.toThrow('disk')
  expect(rows(db, 'SELECT id FROM runs')).toEqual([])
  db.sqlite.exec('DROP TRIGGER broken')
  const { runId } = await engine.startRun(turn)
  expect(await ended(db, runId)).toMatchObject({ status: 'completed' })
})

test('R2-5b, R3-11: a run belongs to a room its agent is in: its own Direct chat, or one with others', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...AGENTS),
      fc.constantFrom(...AGENTS),
      fc.constantFrom('direct', 'member', 'lead', 'stranger'),
      async (agent, other, where) => {
        const made = copyOf()
        const { db } = made
        db.sqlite
          .prepare(
            "INSERT INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at) VALUES ('shared', 'shared', 'room', ?, ?, ?, ?)",
          )
          .run(
            where === 'lead' ? agent : null,
            JSON.stringify(AGENTS.filter((id) => id !== agent || where === 'member')),
            AT,
            AT,
          )
        const room = where === 'direct' ? `direct-${other}` : 'shared'
        const { engine } = engineOn(made, { scripts: () => [say('Hi.'), done] })
        const turn = turnFor(db, agent, 'hello', room)
        if (where === 'member' || where === 'lead' || room === `direct-${agent}`) {
          await ended(db, (await engine.startRun(turn)).runId)
          expect(rows(db, 'SELECT agent_id, room_id FROM score_sessions')).toEqual([
            { agent_id: agent, room_id: room },
          ])
        } else {
          expect(await refusal(engine.startRun(turn))).toMatchObject({
            code: 'not_member',
            details: { notice: 'This agent isn’t in this room, so it can’t answer here.' },
          })
          expect(rows(db, 'SELECT id FROM runs')).toEqual([])
        }
        await closeAll()
      },
    ),
    { numRuns: 25 },
  )
})

test('R2-5a: a place is given back once per run, however it ends', async () => {
  const ending = fc.constantFrom('reply', 'fail', 'cut', 'stop', 'reject')
  await fc.assert(
    fc.asyncProperty(fc.array(ending, { minLength: 1, maxLength: 12 }), async (endings) => {
      const made = copyOf()
      const { db } = made
      const { engine } = engineOn(made, {
        scripts: (request) => {
          const word = JSON.stringify(request.messages.at(-1))
          if (word.includes('reply')) return [say('Hi.'), done]
          if (word.includes('fail')) return [{ fail: 'auth' }]
          if (word.includes('cut')) return [say('Hi'), { cut: true }]
          return word.includes('stop') ? [say('Hi '), { hang: true }] : []
        },
        // A loop that rejects.
        runTurn: async (spec, parts) => {
          if (spec.input === 'reject') throw new Error('a fault')
          return (await import('./engine-helpers.ts')).simpleTurn(spec, parts)
        },
      })
      for (const [i, word] of endings.entries()) {
        const agentId = AGENTS[i % 4]!
        const { runId } = await engine.startRun(turnFor(db, agentId, word))
        if (word === 'stop') expect(await engine.stopRun({ agentId, runId })).toBe('stopped')
        await ended(db, runId)
      }
      // All eight are free: eight turns that hang fit, and no ninth.
      const hanging = Array.from({ length: 8 }, (_, i) => turnFor(db, AGENTS[i % 4], 'stop'))
      for (const turn of hanging) {
        expect(engine.hasPlace()).toBe(true)
        await engine.startRun(turn)
      }
      expect(engine.hasPlace()).toBe(false)
      await engine.close()
      await closeAll()
    }),
    { numRuns: 15 },
  )
  const places = new Places(1)
  expect([places.take('a'), places.take('a'), places.take('b')]).toEqual([true, true, false])
  places.give('b')
  expect(places.free()).toBe(0)
  places.give('a')
  places.give('a')
  expect(places.free()).toBe(1)
})

test('a loop that rejects ends the run as failed, in words of Score’s own', async () => {
  const made = copyOf()
  const { db } = made
  const { engine, errors } = engineOn(made, { runTurn: () => Promise.reject(new Error('inside')) })
  const { runId } = await engine.startRun(turnFor(db))
  await ended(db, runId)
  expect(runRow(db, runId)).toMatchObject({ status: 'failed', cost_usd: 0 })
  expect(chatTexts(db, runId).join()).not.toContain('inside')
  expect(errors).toHaveLength(1)
})
