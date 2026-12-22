import fc from 'fast-check'
import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { applyMove, moveFromHermes, prepareMove } from '../../src/domain/hermes-copy/apply.ts'
import { returnToHermes } from '../../src/domain/hermes-copy/back.ts'
import { copiedWork } from '../../src/domain/hermes-copy/copied-work.ts'
import { leaveInHermes } from '../../src/domain/hermes-copy/leave.ts'
import { engineOf } from '../../src/engines/engine-of.ts'
import '../helpers/fast-check-seed.ts'
import { jobOf, skillOf, taskOf } from './copy-helpers.ts'
import {
  everything,
  scoreHasWork,
  withMoveWorld,
  type MoveWorld,
  type Values,
} from './move-helpers.ts'

// RT.R7-4: R7-4a (whole or not there), R7-4b (nothing is written to Hermes) and R7-4c (every record is kept).

scoreHasWork()

const AGENTS = ['builder', 'reviewer'] as const
const HEAD = 'You worked on another engine then'
type Name = 'hermes' | 'score' | 'codex'
const agent = fc.constantFrom(...AGENTS)
const step = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ do: fc.constant('ask' as const), agent, chat: fc.nat(2) }),
  },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('finish' as const), at: fc.nat(3) }) },
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('go' as const),
      agent,
      to: fc.constantFrom<Name>('hermes', 'score', 'score', 'codex'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('stop' as const), at: fc.nat(9) }) },
  // The person goes on using Hermes itself.
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('find' as const),
      agent,
      what: fc.constantFrom('notes', 'skills', 'jobs', 'tasks', 'texts'),
      n: fc.nat(3),
    }),
  },
)

function find(world: MoveWorld, id: string, what: string, n: number) {
  const has = { ...world.hermes.get(id) }
  const add = <T>(list: T[] | undefined, one: T, same: (other: T) => boolean) => [
    ...(list ?? []).filter((other) => !same(other)),
    one,
  ]
  if (what === 'notes')
    has.notes = add(has.notes, { about: 'work', text: `Note ${n}` }, ({ text }) =>
      text.endsWith(String(n)),
    )
  if (what === 'skills')
    has.skills = add(
      has.skills as Values['skills'],
      skillOf(`skill-${n}`, `Of ${id}`) as Values['skills'][number],
      ({ name }) => name === `skill-${n}`,
    )
  if (what === 'jobs')
    has.jobs = add(has.jobs, jobOf({ id: `job-${n}` }), (job) => job.id === `job-${n}`)
  if (what === 'tasks')
    has.tasks = add(
      has.tasks,
      taskOf({ id: `${id}-${n}`, assignee: id, body: `${(has.tasks ?? []).length}` }),
      (task) => task.id === `${id}-${n}`,
    )
  if (what === 'texts') has.texts = { role: `Role ${n}`, soul: `Soul ${n}`, agents: null }
  world.hermes.set(id, has)
}

/** Everything the person sees and keeps, but not the clock of each room. */
const kept = ({ db }: MoveWorld) => [
  ...['messages', 'jobs', 'message_runs', 'runs', 'job_sessions', 'score_sessions'].map((table) =>
    db.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all(),
  ),
  db.sqlite.prepare('SELECT id, name, kind, members, lead_agent_id FROM rooms ORDER BY id').all(),
]
/** Of notes, ticks, copied jobs and tasks: how many there are, and how many different ones. */
const doubled = ({ db }: MoveWorld) =>
  [
    'SELECT count(*) - count(DISTINCT agent_id || text) AS n FROM score_memory WHERE removed_at IS NULL',
    'SELECT count(*) - count(DISTINCT origin_key) AS n FROM score_tasks',
    `SELECT (SELECT count(*) FROM score_repeating)
       - (SELECT count(*) FROM command_intents WHERE id >= 'hermes-copy:job' AND id < 'hermes-copy:jobz') AS n`,
    'SELECT count(*) AS n FROM score_skills a JOIN score_skills b ON a.digest = b.digest AND a.name < b.name',
  ].map((sql) => (db.sqlite.prepare(sql).get() as { n: number }).n)
const hasOwnWork = ({ db }: MoveWorld, id: string) =>
  db.sqlite
    .prepare(
      `SELECT 1 FROM score_repeating WHERE agent_id = ?1 AND removed_at IS NULL
       UNION ALL SELECT 1 FROM score_tasks WHERE assignee = ?1 AND status NOT IN ('done', 'archived')`,
    )
    .get(id) !== undefined

test('any chain of moves, returns and changes keeps every record, doubles nothing, and asks Hermes for nothing', async () => {
  let moves = 0
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 6, maxLength: 18 }), async (steps) => {
      await withMoveWorld([...AGENTS], async (world) => {
        const { db, dispatcher, started, stopped, port, errors } = world
        world.room('room', [...AGENTS])
        for (const id of AGENTS) world.room(`direct-${id}`, [id], 'direct')
        const engine: Record<string, Name> = { builder: 'hermes', reviewer: 'hermes' }
        const open: string[] = []
        const talk = new Map<string, { before: boolean; since: number }>()
        const isBusy = (id: string) =>
          started.some((turn) => open.includes(turn.runId) && turn.agentId === id)
        for (const each of steps) {
          if (each.do === 'find') find(world, each.agent, each.what, each.n)
          else if (each.do === 'ask') {
            if (isBusy(each.agent)) continue
            const chat = each.chat === 0 ? 'room' : `direct-${each.agent}`
            await world.ask(chat, each.agent)
            await dispatcher.dispatch()
            const turn = started.at(-1)!
            expect(turn).toMatchObject({ engine: engine[each.agent], agentId: each.agent })
            const key = `${chat} ${each.agent}`
            const known = talk.get(key) ?? { before: false, since: 0 }
            expect(turn.input.includes(HEAD)).toBe(known.before && known.since === 0)
            const mine = started.filter((s) => s.roomId === chat && s.agentId === each.agent)
            expect(turn.resumed).toBe(
              turn.engine === 'codex' && known.since > 0 ? `cli-${mine.at(-2)!.runId}` : null,
            )
            talk.set(key, { ...known, since: known.since + 1 })
            open.push(turn.runId)
          } else if (each.do === 'finish') {
            const [runId] = open.splice(each.at % (open.length || 1), 1)
            if (runId) await world.finish(runId)
          } else if (each.do === 'stop') {
            const run = started[each.at % (started.length || 1)]
            if (!run) continue
            const { runId, agentId } = run
            await port.engines.engineOfRun(runId, agentId).stopRun({ agentId, runId })
            expect(stopped.at(-1)).toEqual({ engine: run.engine, runId })
          } else {
            const { agent: id, to } = each
            const from = engine[id]!
            if (from === to) continue
            const before = kept(world)
            const go = async () => {
              if (to === 'hermes') world.back(id)
              else if (from === 'hermes') await world.move(id, { to })
              else world.change(id, to)
            }
            if (isBusy(id)) await expect(go()).rejects.toMatchObject({ code: 'agent_busy' })
            else if (to === 'codex' && hasOwnWork(world, id))
              await expect(go()).rejects.toMatchObject({ code: 'engine_change_blocked' })
            else {
              await go()
              moves++
              engine[id] = to
              for (const [key, known] of talk)
                if (key.endsWith(` ${id}`))
                  talk.set(key, { before: known.before || known.since > 0, since: 0 })
            }
            expect(kept(world)).toEqual(before)
          }
          for (const id of AGENTS) expect(engineOf(db.sqlite, id)).toBe(engine[id])
          expect(doubled(world)).toEqual([0, 0, 0, 0])
          const listed = await port.engines.listAgents()
          const there = listed.filter((one) => one.engine === 'hermes').map(({ id }) => id)
          expect(there).toEqual(AGENTS.filter((id) => engine[id] === 'hermes'))
        }
        expect(errors).toEqual([])
        expect(world.asked).toEqual([])
      })
    }),
    { numRuns: 30 },
  )
  expect(moves).toBeGreaterThan(30)
}, 90_000)

/** A connection that fails at its `at`-th statement. */
function failing(sqlite: DatabaseSync, at: number) {
  const seen = { n: 0 }
  const count = () => {
    if (++seen.n === at) throw new Error(`Failed at ${at}`)
  }
  const wrap = <T extends object>(target: T, names: readonly string[]): T =>
    new Proxy(target, {
      get(from, name) {
        const value: unknown = Reflect.get(from, name, from)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          if (names.includes(String(name))) count()
          const result: unknown = Reflect.apply(value, from, args)
          return name === 'prepare' ? wrap(result as object, ['run', 'get', 'all']) : result
        }
      },
    })
  return { sqlite: wrap(sqlite, ['exec']), seen }
}

test('a failure at any statement of a move, a return or a leaving: nothing of it is there', async () => {
  await withMoveWorld(['builder', 'reviewer'], async (world) => {
    const { db, deps, hermes } = world
    world.room('chat', ['builder'], 'direct')
    await world.ask('chat', 'builder')
    await world.dispatcher.dispatch()
    await world.finish(world.started[0]!.runId)
    for (const what of ['notes', 'skills', 'jobs', 'tasks', 'texts'])
      find(world, 'builder', what, 1)
    const now = new Date().toISOString()
    const failEverywhere = (work: (sqlite: DatabaseSync) => unknown) => {
      const before = everything(db.sqlite)
      let statements = 0
      for (let at = 1; ; at++) {
        const { sqlite, seen } = failing(db.sqlite, at)
        let failed = false
        try {
          db.tx(() => {
            work(sqlite)
            // The last one is the commit's.
            statements = seen.n
            if (seen.n < at) throw new Error('No failure left')
          })
        } catch (error) {
          failed = String(error).includes(`Failed at ${at}`)
        }
        expect(everything(db.sqlite)).toEqual(before)
        if (!failed) break
      }
      expect(statements).toBeGreaterThan(20)
    }
    const toScore = await prepareMove(deps, 'builder', await world.look('builder'))
    failEverywhere((sqlite) => applyMove(sqlite, toScore, now))
    failEverywhere((sqlite) => leaveInHermes(sqlite, 'builder', now))
    hermes.set('reviewer', { texts: { role: '', soul: 'Calm.', agents: null } })
    const toCodex = await prepareMove(deps, 'reviewer', await world.look('reviewer', 'codex'))
    failEverywhere((sqlite) => applyMove(sqlite, toCodex, now))
    for (const [id, ready] of [
      ['builder', toScore],
      ['reviewer', toCodex],
    ] as const) {
      db.tx((sqlite) => applyMove(sqlite, ready, now))
      failEverywhere((sqlite) => returnToHermes(sqlite, copiedWork, id, now))
    }
  })
}, 90_000)

/** Where in the move the person's message comes. */
const MOMENTS = ['before', 'reading', 'folder', 'queued', 'after'] as const

test('a move and a new turn at the same moment: the turn is whole on one engine, or the move is refused', async () => {
  const outcomes = new Set<string>()
  await fc.assert(
    fc.asyncProperty(fc.constantFrom(...MOMENTS), fc.nat(3), async (moment, ticks) => {
      await withMoveWorld(['builder'], async (world) => {
        world.room('chat', ['builder'], 'direct')
        const request = await world.look('builder')
        const { deps } = world
        let reached: () => void
        const there = new Promise<void>((done) => (reached = done))
        const at = (now: (typeof MOMENTS)[number]) => {
          if (now === moment) reached()
        }
        const watched = {
          ...deps,
          source: {
            ...deps.source,
            texts: (id: string) => {
              at('reading')
              return deps.source.texts(id)
            },
          },
          folderOf: (id: string) => {
            at('folder')
            return deps.folderOf(id)
          },
          ingest: {
            submit: (what: Parameters<typeof deps.ingest.submit>[0]) => {
              const answer = deps.ingest.submit(what)
              at('queued')
              return answer
            },
          },
        }
        const turn = async () => {
          await there
          for (let i = 0; i < ticks; i++) await Promise.resolve()
          await world.ask('chat', 'builder')
          await world.dispatcher.dispatch()
        }
        const move = async () => {
          at('before')
          const moved = await moveFromHermes(watched, 'builder', request).then(
            () => true,
            (error: unknown) => {
              expect(error).toMatchObject({ status: 409, code: 'agent_busy' })
              return false
            },
          )
          at('after')
          return moved
        }
        const [moved] = await Promise.all([move(), turn()])
        outcomes.add(`${moment} ${moved}`)
        const engine = moved ? 'score' : 'hermes'
        expect(world.started.map((one) => one.engine)).toEqual([engine])
        expect(engineOf(world.db.sqlite, 'builder')).toBe(engine)
      })
    }),
    { numRuns: 20, examples: MOMENTS.map((moment) => [moment, 0]) },
  )
  for (const outcome of ['before false', 'reading false', 'queued true', 'after true'])
    expect([...outcomes]).toContain(outcome)
}, 60_000)
