import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { reserveMessageRun } from '../../src/domain/message-runs.ts'
import { insertRoom, storeMessage } from '../../src/domain/rooms.ts'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { enginePort } from '../../src/engines/registry.ts'
import type { ServerPort } from '../../src/engines/port.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import { AGENTS, exchangeHarness, type Harness } from '../domain/exchange-harness.ts'

// Decision 197: agents that never finish, handing over the moment they are started, so one dispatcher pass lasts as long
// as they talk. Every other room still gets its turn.

let h: Harness
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  h = exchangeHarness()
})
afterEach(() => {
  h.close()
  vi.useRealTimers()
})

let seq = 0
/** The person's message in another room and the turn it starts; returns its text. */
function askElsewhere(room: number, agentId: string): string {
  const roomId = `other-${room}`
  const id = `q${++seq}`
  // The talk's own clock, so the queue's order is the order of asking.
  const now = h.tick()
  if (!h.db.sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(roomId))
    insertRoom(
      h.db.sqlite,
      { id: roomId, name: roomId, kind: 'room', leadAgentId: 'lead', members: AGENTS },
      now,
    )
  storeMessage(
    h.db.sqlite,
    {
      id,
      roomId,
      author: { kind: 'you' },
      to: [agentId],
      parts: [{ kind: 'text', text: id }],
      createdAt: now,
      streaming: false,
      refs: [],
    },
    now,
  )
  reserveMessageRun(
    h.db.sqlite,
    { parentMessageId: id, roomId, agentId, chainId: id, hop: 0, input: id, agents: AGENTS },
    now,
  )
  return id
}

type Ask = { at: number; room: number; agent: string; fails: number }

test('NT-5: beside agents that never stop talking, a turn of another room starts after at most the turns queued before it, also one that has to be tried again', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          at: fc.integer({ min: 1, max: 40 }),
          room: fc.nat(3),
          agent: fc.constantFrom(...AGENTS),
          fails: fc.constantFrom(0, 0, 0, 1, 2),
        }),
        { minLength: 1, maxLength: 12 },
      ),
      async (asks: Ask[]) => {
        h.close()
        h = exchangeHarness()
        vi.setSystemTime(Date.UTC(2026, 9, 24, 10))
        const errors: unknown[] = []
        const started = new Map<string, number>()
        const asked = new Map<string, { at: number; ahead: number; fails: number }>()
        let starts = 0
        const TURNS = 120
        const startRun = (req: { agentId: string; turnId: string }) => {
          starts++
          vi.setSystemTime(Date.now() + 1000)
          const row = h.db.sqlite
            .prepare('SELECT room_id, parent_message_id AS q FROM message_runs WHERE turn_id = ?')
            .get(req.turnId) as { room_id: string; q: string }
          for (const ask of asks.filter((one) => one.at === starts)) {
            const { n } = h.db.sqlite
              .prepare("SELECT count(*) AS n FROM message_runs WHERE state = 'pending'")
              .get() as { n: number }
            asked.set(askElsewhere(ask.room, ask.agent), {
              at: starts,
              ahead: n,
              fails: ask.fails,
            })
          }
          const elsewhere = asked.get(row.q)
          if (elsewhere && elsewhere.fails > 0) {
            elsewhere.fails--
            return Promise.reject(new Error('busy for a moment'))
          }
          const turn = h.start(req.agentId, req.turnId)
          if (elsewhere) started.set(row.q, starts)
          else if (starts < TURNS)
            h.act(turn, {
              action: 'handoff',
              to: AGENTS[(AGENTS.indexOf(req.agentId) + 1) % AGENTS.length]!,
              note: 'Yours.',
            })
          h.finish(turn, 'Said it.')
          return Promise.resolve({ runId: turn.runId })
        }
        const ingest = createIngest(h.db, { clock: () => Date.now() })
        const port = enginePort({ port: {} as ServerPort, db: h.db })
        const engineFor = port.engines.engineFor
        port.engines.engineFor = (id) => ({ ...engineFor(id), startRun }) as never
        const dispatcher = new RoutingDispatcher(h.db, ingest, port, (error) => errors.push(error))
        const failing = asks.reduce((sum, ask) => sum + ask.fails, 0)
        try {
          h.ask('lead', 'Talk it over.')
          // One pass: it ends only once the talk does. A turn that failed is reported at its end.
          await dispatcher.dispatch().catch(() => undefined)
          expect(starts).toBeGreaterThanOrEqual(TURNS)
          expect(asked.size).toBe(asks.length)
          for (const [id, ask] of asked) {
            const at = started.get(id)
            expect(at, `${id} never started`).toBeDefined()
            // A try that fails costs this turn 10 s (10 starts here), and each turn before it may fail too.
            expect(at! - ask.at).toBeLessThanOrEqual(ask.ahead + 1 + failing * 12)
          }
          expect(errors).toHaveLength(failing)
        } finally {
          await dispatcher.close()
          await ingest.close()
        }
      },
    ),
    { numRuns: 15 },
  )
}, 120_000)
