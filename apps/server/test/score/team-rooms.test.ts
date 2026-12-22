import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { stopJob } from '../../src/domain/exchanges/decisions.ts'
import { reserveMessageRun } from '../../src/domain/message-runs.ts'
import { insertRoom, storeMessage } from '../../src/domain/rooms.ts'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { enginePort } from '../../src/engines/registry.ts'
import { LIMITS } from '../../src/runtimes/score/types.ts'
import { recordingPort, storeProfile } from '../engines/engines-helpers.ts'
import { scoreCan } from '../engines/score-can.ts'
import { AGENTS, AT, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { answersIn, reply, teamEngine, type Script } from './team-helpers.ts'

// RT.R3-11: Score agents in a room, from the dispatcher to the chat.

engineSuite()
let back: () => void
let dispatcher: RoutingDispatcher | undefined
beforeEach(() => void (back = scoreCan(true)))
afterEach(async () => {
  await dispatcher?.close()
  dispatcher = undefined
  back()
})

function roomOf(members: string[], script: Script) {
  const made = copyOf()
  const { db, ingest } = made
  for (const id of members) if (!AGENTS.includes(id)) storeProfile(db, id, 'score')
  insertRoom(
    db.sqlite,
    { id: 'team', name: '#team', kind: 'room', leadAgentId: members[0]!, members },
    AT,
  )
  db.sqlite.exec("UPDATE rooms SET routing = 'exchanges' WHERE id = 'team'")
  const world = teamEngine(made, {
    script,
    orchestrator: () => ({ handleTool: () => Promise.reject(new Error('No job here')) }),
  })
  const { port } = recordingPort({ readOutsideSession: null })
  const errors: unknown[] = []
  const holdless = new Proxy(port, {
    get: (target, name) =>
      name === 'executionHold' ? () => null : (Reflect.get(target, name) as unknown),
  })
  dispatcher = new RoutingDispatcher(
    db,
    ingest,
    enginePort({ port: holdless, db, score: world.engine }),
    (error) => errors.push(error),
  )
  return {
    ...world,
    ...{ db, ingest, dispatcherErrors: errors, kick: () => dispatcher!.kick() },
    ask(to: string[]) {
      db.tx((sqlite) => {
        const parts = [{ kind: 'text' as const, text: 'Please begin.' }]
        storeMessage(
          sqlite,
          {
            ...{ id: 'you-1', roomId: 'team', author: { kind: 'you' }, to, parts, refs: [] },
            ...{ streaming: false, createdAt: AT },
          },
          AT,
        )
        for (const agentId of to)
          reserveMessageRun(
            sqlite,
            {
              ...{ parentMessageId: 'you-1', roomId: 'team', agentId, chainId: 'you-1', hop: 0 },
              ...{ input: 'Please begin.', agents: members },
            },
            AT,
          )
      })
      dispatcher!.kick()
    },
    count: (sql: string) => rows(db, sql).length,
    async until(done: () => boolean) {
      for (let i = 0; i < 800; i += 1) {
        if (done()) return
        await wait(10)
      }
      throw new Error(
        JSON.stringify({
          errors: [...errors, ...world.errors].map(String),
          turns: rows(db, 'SELECT agent_id, state FROM message_runs').slice(0, 20),
          runs: rows(db, 'SELECT profile, status, error FROM runs').slice(0, 20),
        }),
      )
    },
  }
}

test('more Score agents woken than there are places: the others stay queued, and run when one is free', async () => {
  const team = Array.from({ length: LIMITS.places + 3 }, (_, i) => `helper-${i}`)
  let open = false
  const script: Script = () => (open ? reply('Here.') : [{ wait: 150 }, ...reply('Here.')])
  const world = roomOf(team, script)
  world.ask(team)
  const running = "SELECT 1 FROM runs WHERE status = 'running'"
  const pending = "SELECT 1 FROM message_runs WHERE state = 'pending'"
  await world.until(() => world.count(running) === LIMITS.places)
  expect(world.count(pending)).toBe(3)
  open = true
  await world.until(
    () => world.count("SELECT 1 FROM runs WHERE status = 'completed'") === team.length,
  )
  expect(world.count(pending)).toBe(0)
  expect(world.count("SELECT 1 FROM message_runs WHERE state = 'failed'")).toBe(0)
  expect([...world.errors, ...world.dispatcherErrors]).toEqual([])
}, 30_000)

test('two Score agents hand work to each other for as long as they like, until the person stops the job (decision 197)', async () => {
  const world = roomOf(['lead', 'builder'], (request, input) => {
    if (answersIn(request).length > 0) return reply('Over to you.')
    const other = input.startsWith('[Score] You are lead') ? 'builder' : 'lead'
    // A model takes a moment; without one the talk would never let go of the event loop.
    return [
      { wait: 1 },
      ...reply('I pass it on.', ['score_handoff', { to: other, note: 'Your turn.' }]),
    ]
  })
  world.ask(['lead'])
  const turns = () => world.count('SELECT 1 FROM message_runs')
  // Over every limit there was: 8 turns of an exchange, 20 of a job.
  await world.until(() => turns() > 40)
  expect(rows(world.db, "SELECT DISTINCT state FROM jobs WHERE room_id = 'team'")).toEqual([
    { state: 'working' },
  ])
  expect(rows(world.db, 'SELECT xtc_hash FROM message_runs WHERE xtc_hash IS NOT NULL')).toEqual([])
  for (const request of world.requests) {
    expect(JSON.stringify(request)).not.toMatch(/capability|xtc_/i)
    // Its helpers are named once, in the system text (RT.R4-9), and never in what the room says.
    expect(request.system.match(/You may use subagents/g)).toHaveLength(1)
    expect(JSON.stringify(request.messages)).not.toMatch(/subagent/i)
  }

  const jobId = String(rows(world.db, "SELECT id FROM jobs WHERE room_id = 'team'")[0]!['id'])
  world.db.tx((sqlite) => stopJob(sqlite, jobId, new Date().toISOString()))
  await world.until(() => world.count('SELECT 1 FROM runs WHERE ended_at IS NULL') === 0)
  const stopped = turns()
  world.kick()
  await wait(200)
  expect(turns()).toBe(stopped)
  expect([...world.errors, ...world.dispatcherErrors]).toEqual([])
}, 30_000)
