import type { Engine } from '@score/contract'
import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { reserveMessageRun } from '../../src/domain/message-runs.ts'
import { insertRoom, storeMessage } from '../../src/domain/rooms.ts'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { enginePort } from '../../src/engines/registry.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import type { CodingRuntime } from '../../src/runtimes/coding/service.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import { openMigrated } from '../orchestration/harness-db.ts'
import { storeAgent } from './engines-helpers.ts'
import { scoreStub } from './score-stub.ts'
import { scoreCanNothing } from './score-can.ts'

scoreCanNothing()

// RT.R2-9 part B 3 and 4: a turn that waits for a place holds up nobody, and an agent that can't act is given no right to.

const HERMES = ['lead', 'builder', 'reviewer', 'designer']
const CODEX = ['codex-a', 'codex-b', 'codex-c', 'codex-d']
const HANDED = 'builder asks you to review their work. End with score_approve or score_send_back.'
const SCORE = Array.from({ length: 10 }, (_, at) => `score-${at}`)

type Where = 'direct' | 'room' | 'handed'

interface Setup {
  db: ScoreDb
  ingest: Ingest
  stub: Awaited<ReturnType<typeof scoreStub>>
  errors: unknown[]
  /** Every start, whichever engine took it. */
  starts: { agentId: string; render: boolean; input: string }[]
  /** `room`: in a room with others. `handed`: in its own Direct chat, by another agent. */
  ask(agentId: string, where?: Where): string
  dispatcher(): RoutingDispatcher
}

async function withSetup(places: number, work: (setup: Setup) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'score-places-'))
  const db = openMigrated(dir)
  const scheduler = new FakeScheduler()
  const ingest = createIngest(db, { clock: () => scheduler.now() })
  const hermes = new FakePort(1, { db, scheduler }, false, () => ({ text: 'Done.', tools: [] }))
  await hermes.start(ingest)
  scheduler.clearTimeout(0)
  const stub = await scoreStub({ db, ingest, port: hermes }, SCORE, places)
  for (const id of CODEX) storeAgent(db, id, 'codex')
  const starts: Setup['starts'] = []
  const coding = {
    turnedOffReason: () => null,
    startRun: () => Promise.resolve({ runId: 'cr_1' }),
  } as unknown as CodingRuntime
  const port = enginePort({ port: hermes, db, coding, score: stub.score })
  const engineFor = port.engines.engineFor
  port.engines.engineFor = (id) => {
    const engine = engineFor(id)
    return {
      ...engine,
      startRun: (req) => {
        starts.push({ agentId: id, render: req.render !== undefined, input: req.input })
        // A coding run is made by its own runtime; here the turn only has to leave the queue.
        if (engine.engine === 'codex')
          db.sqlite
            .prepare("UPDATE message_runs SET state = 'active' WHERE turn_id = ?")
            .run(req.turnId!)
        return engine.startRun(req)
      },
    }
  }
  const errors: unknown[] = []
  const open: RoutingDispatcher[] = []
  let seq = 0
  const now = () => new Date(scheduler.now() + ++seq).toISOString()
  try {
    await work({
      db,
      ingest,
      stub,
      errors,
      starts,
      ask(agentId, where = 'direct') {
        const roomId = where === 'room' ? 'plain' : `direct-${agentId}`
        const text = where === 'handed' ? HANDED : 'Hello'
        const id = `m${++seq}`
        db.tx((sqlite) => {
          if (!sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(roomId))
            insertRoom(
              sqlite,
              {
                id: roomId,
                name: roomId,
                ...(where === 'room'
                  ? { kind: 'room', leadAgentId: 'lead', members: HERMES }
                  : { kind: 'direct', leadAgentId: agentId, members: [agentId] }),
              },
              now(),
            )
          storeMessage(
            sqlite,
            {
              id,
              roomId,
              author: { kind: 'you' },
              to: [],
              parts: [{ kind: 'text', text }],
              createdAt: now(),
              streaming: false,
              refs: [],
            },
            now(),
          )
          reserveMessageRun(
            sqlite,
            {
              parentMessageId: id,
              roomId,
              agentId,
              chainId: id,
              hop: where === 'handed' ? 1 : 0,
              input: text,
              agents: [],
            },
            now(),
          )
        })
        return id
      },
      dispatcher() {
        const one = new RoutingDispatcher(db, ingest, port, (error) => errors.push(error))
        open.push(one)
        return one
      },
    })
  } finally {
    for (const one of open) await one.close()
    await hermes.stop()
    await ingest.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
const turnOf = (db: ScoreDb, messageId: string) =>
  db.sqlite
    .prepare(
      'SELECT state, admission_input, xtc_hash FROM message_runs WHERE parent_message_id = ?',
    )
    .get(messageId) as { state: string; admission_input: string | null; xtc_hash: string | null }

test('the ninth turn waits without an error, a Hermes turn behind it starts at once, and it starts when a place is free', () =>
  withSetup(8, async ({ db, stub, errors, starts, ask, dispatcher }) => {
    const first = dispatcher()
    const asked = SCORE.slice(0, 9).map((id) => ask(id))
    ask('lead')
    ask('codex-a')
    await first.dispatch()
    expect(starts.map((one) => one.agentId)).toEqual([...SCORE.slice(0, 8), 'lead', 'codex-a'])
    // Untried: not even its context is frozen, and asking again changes nothing.
    await first.dispatch()
    expect(turnOf(db, asked[8]!)).toEqual({
      state: 'pending',
      admission_input: null,
      xtc_hash: null,
    })
    expect(errors).toEqual([])
    await stub.finish(stub.started[0]!.runId)
    await vi.waitFor(() => expect(stub.started.at(-1)!.agentId).toBe(SCORE[8]))
    expect(errors).toEqual([])
  }))

test('a turn that waits for a place is still queued after a restart, and starts then', () =>
  withSetup(1, async ({ db, stub, errors, ask, dispatcher }) => {
    const before = dispatcher()
    ask('score-0')
    const waiting = ask('score-1')
    await before.dispatch()
    await before.close()
    expect(turnOf(db, waiting).state).toBe('pending')
    // The runs of the stopped server ended with it.
    await stub.finish(stub.started[0]!.runId)
    expect(turnOf(db, waiting).state).toBe('pending')
    await dispatcher().dispatch()
    expect(stub.started.map((one) => one.agentId)).toEqual(['score-0', 'score-1'])
    expect(errors).toEqual([])
  }))

const refusalOf = (id: string, where: Where): string | null =>
  engineOfId(id) !== 'score' || where === 'direct'
    ? null
    : where === 'room'
      ? `${id} works in its Direct chat only for now.`
      : `${id} can’t be handed work yet.`

test('R2-9c: a turn a Score agent may not take is refused at once however few places are free, and no engine sees it', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: 2 }),
      fc.uniqueArray(
        fc.record({
          id: fc.constantFrom(...HERMES, ...SCORE.slice(0, 4)),
          where: fc.constantFrom<Where>('direct', 'room', 'handed'),
        }),
        { minLength: 1, maxLength: 8, selector: (one) => one.id },
      ),
      (places, queue) =>
        withSetup(places, async ({ db, stub, errors, starts, ask, dispatcher }) => {
          const asked = queue.map((one) => ({ ...one, message: ask(one.id, one.where) }))
          await dispatcher().dispatch()
          let free = places
          for (const { id, where, message } of asked) {
            const words = refusalOf(id, where)
            const waits = words === null && engineOfId(id) === 'score' && free-- <= 0
            const turn = turnOf(db, message)
            expect(turn.state).toBe(words !== null ? 'failed' : waits ? 'pending' : 'active')
            expect(starts.some((start) => start.agentId === id)).toBe(words === null && !waits)
            if (words === null) continue
            // Refused before its context was frozen, and the reply says why.
            expect(turn.admission_input).toBeNull()
            const reply = db.sqlite
              .prepare(
                'SELECT m.parts FROM messages m JOIN message_runs r ON r.message_id = m.id WHERE r.parent_message_id = ?',
              )
              .get(message) as { parts: string }
            expect(JSON.parse(reply.parts)).toEqual([{ kind: 'text', text: words }])
          }
          for (const start of starts)
            if (engineOfId(start.agentId) === 'score') expect(start.input).not.toContain('score_')
          expect(stub.refused).toEqual([])
          expect(errors).toEqual([])
        }),
    ),
    { numRuns: 25 },
  )
}, 60_000)

const engineOfId = (id: string): Engine =>
  id.startsWith('score') ? 'score' : id.startsWith('codex') ? 'codex' : 'hermes'

test('R2-9a, R2-9b: whatever is queued and however few places there are, only Score turns wait, in order, and only Hermes turns get a capability', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: 4 }),
      fc.uniqueArray(fc.constantFrom(...HERMES, ...CODEX, ...SCORE), {
        minLength: 1,
        maxLength: 12,
      }),
      (places, queue) =>
        withSetup(places, async ({ db, stub, errors, starts, ask, dispatcher }) => {
          const asked = new Map(queue.map((id) => [id, ask(id)]))
          const score = queue.filter((id) => engineOfId(id) === 'score')
          const one = dispatcher()
          await one.dispatch()
          expect(starts.map((start) => start.agentId)).toEqual(
            queue.filter((id) => engineOfId(id) !== 'score' || score.indexOf(id) < places),
          )
          for (const id of queue) {
            const turn = turnOf(db, asked.get(id)!)
            const waits = engineOfId(id) === 'score' && score.indexOf(id) >= places
            expect(turn.state).toBe(waits ? 'pending' : 'active')
            expect(turn.xtc_hash !== null).toBe(engineOfId(id) === 'hermes')
          }
          for (const { agentId, render, input } of starts) {
            expect(render).toBe(engineOfId(agentId) === 'hermes')
            expect(/score_|score-action|subagents|SCORE_EXCHANGE/.test(input)).toBe(
              engineOfId(agentId) !== 'score',
            )
          }
          // Each place given back starts the next one.
          for (let done = 0; places > 0 && done < score.length; done++) {
            await stub.finish(stub.started[done]!.runId)
            await one.dispatch()
          }
          if (places > 0) expect(stub.started.map((start) => start.agentId)).toEqual(score)
          expect(errors).toEqual([])
        }),
    ),
    { numRuns: 25 },
  )
}, 60_000)
