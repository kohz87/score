import fc from 'fast-check'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { engineOf } from '../../src/engines/engine-of.ts'
import '../helpers/fast-check-seed.ts'
import { withChangeWorld, type ChangeWorld } from './engine-change-helpers.ts'
import { scoreCan } from './score-can.ts'

// RT.R3-13: random changes with turns in between. 13 #3 and #27, and R3-13c.

let back: () => void
beforeAll(() => void (back = scoreCan(true)))
afterAll(() => back())

const AGENTS = ['builder', 'reviewer'] as const
const CHATS = ['room-a', 'room-b', 'direct-builder', 'direct-reviewer'] as const
const HEAD = 'You worked on another engine then'
const step = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('ask' as const),
      agent: fc.constantFrom(...AGENTS),
      chat: fc.nat(2),
    }),
  },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('finish' as const), at: fc.nat(3) }) },
  {
    weight: 4,
    arbitrary: fc.record({ do: fc.constant('change' as const), agent: fc.constantFrom(...AGENTS) }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('stop' as const), at: fc.nat(9) }) },
)
const other = (engine: string) => (engine === 'score' ? 'codex' : 'score')
/** Everything the person sees and keeps, but not the clock of each room. */
const kept = ({ db }: ChangeWorld) =>
  ['messages', 'jobs', 'message_runs', 'runs', 'job_sessions', 'score_sessions'].map((table) =>
    db.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all(),
  )
const chats = ({ db }: ChangeWorld) =>
  db.sqlite.prepare('SELECT id, name, kind, members, lead_agent_id FROM rooms ORDER BY id').all()

test('any changes with turns in between keep every chat, and each turn runs on the engine of its moment', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 16 }), async (steps) => {
      await withChangeWorld({ coders: ['builder'], writers: ['reviewer'] }, async (world) => {
        const { db, dispatcher, started, stopped, port, errors } = world
        world.room('room-a', [...AGENTS])
        world.room('room-b', [...AGENTS])
        for (const agent of AGENTS) world.room(`direct-${agent}`, [agent], 'direct')
        const engine: Record<string, 'score' | 'codex'> = { builder: 'codex', reviewer: 'score' }
        const open: string[] = []
        /** By chat and agent: the turns since the last change, and whether there were any before it. */
        const talk = new Map<string, { before: boolean; since: number }>()
        const talkOf = (key: string) =>
          talk.get(key) ?? talk.set(key, { before: false, since: 0 }).get(key)!
        for (const each of steps) {
          if (each.do === 'ask') {
            const chat = each.chat === 2 ? `direct-${each.agent}` : CHATS[each.chat]!
            if (started.some((s) => open.includes(s.runId) && s.agentId === each.agent)) continue
            await world.ask(chat, each.agent)
            await dispatcher.dispatch()
            const turn = started.at(-1)!
            expect(turn).toMatchObject({
              engine: engine[each.agent],
              agentId: each.agent,
              roomId: chat,
            })
            const known = talkOf(`${chat} ${each.agent}`)
            // Once per chat, with the first turn, and only where something was said before.
            expect(turn.input.includes(HEAD)).toBe(known.before && known.since === 0)
            // The program goes on with its own newest session here, never with one from before a change.
            const mine = started.filter((s) => s.roomId === chat && s.agentId === each.agent)
            expect(turn.resumed).toBe(
              turn.engine === 'codex' && known.since > 0 ? `cli-${mine.at(-2)!.runId}` : null,
            )
            known.since++
            open.push(turn.runId)
          } else if (each.do === 'finish') {
            const [runId] = open.splice(each.at % (open.length || 1), 1)
            if (runId) await world.finish(runId)
          } else if (each.do === 'stop') {
            const run = started[each.at % (started.length || 1)]
            if (!run) continue
            await port.engines
              .engineOfRun(run.runId, run.agentId)
              .stopRun({ agentId: run.agentId, runId: run.runId })
            expect(stopped.at(-1)).toEqual({ engine: run.engine, runId: run.runId })
          } else {
            const { agent } = each
            const busy = started.some((s) => open.includes(s.runId) && s.agentId === agent)
            const [data, rooms] = [kept(world), chats(world)]
            if (busy) expect(() => world.change(agent, other(engine[agent]!))).toThrow('is working')
            else {
              world.change(agent, other(engine[agent]!))
              engine[agent] = other(engine[agent]!)
              for (const [key, known] of talk)
                if (key.endsWith(` ${agent}`))
                  talk.set(key, { before: known.before || known.since > 0, since: 0 })
            }
            expect(kept(world)).toEqual(data)
            expect(chats(world)).toEqual(rooms)
          }
          for (const agent of AGENTS) expect(engineOf(db.sqlite, agent)).toBe(engine[agent])
        }
        expect(errors).toEqual([])
      })
    }),
    { numRuns: 40 },
  )
}, 60_000)

test('a change and a new turn at the same moment: the turn is whole on one engine, or the change is refused', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.boolean(),
      fc.nat(3),
      fc.constantFrom(...AGENTS),
      async (turnFirst, ticks, agent) => {
        await withChangeWorld({ coders: ['builder'], writers: ['reviewer'] }, async (world) => {
          world.room('room-a', [...AGENTS])
          const from = agent === 'builder' ? 'codex' : 'score'
          const wait = async () => {
            for (let i = 0; i < ticks; i++) await Promise.resolve()
          }
          const turn = async () => {
            if (!turnFirst) await wait()
            await world.ask('room-a', agent)
            await world.dispatcher.dispatch()
          }
          const change = async () => {
            if (turnFirst) await wait()
            try {
              world.change(agent, other(from))
              return true
            } catch (error) {
              expect(error).toMatchObject({ status: 409, code: 'agent_busy' })
              return false
            }
          }
          const [changed] = await Promise.all([change(), turn()])
          expect(world.started).toHaveLength(1)
          const now = changed ? other(from) : from
          expect(world.started[0]!.engine).toBe(now)
          expect(engineOf(world.db.sqlite, agent)).toBe(now)
          expect(world.db.sqlite.prepare('SELECT runtime FROM runs').all()).toEqual([
            { runtime: now },
          ])
        })
      },
    ),
    { numRuns: 16 },
  )
}, 60_000)

test('a queued turn, not started yet, already refuses the change', async () => {
  await withChangeWorld({ coders: ['builder'], writers: [] }, async (world) => {
    world.room('room-a', ['builder'])
    await world.ask('room-a', 'builder')
    expect(() => world.change('builder', 'score')).toThrow('is working')
    await world.dispatcher.dispatch()
    expect(world.started[0]!.engine).toBe('codex')
  })
})
