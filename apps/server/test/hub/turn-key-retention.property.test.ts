import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createIngest, retireIngestKeys, type Ingest } from '../../src/hub/index.ts'
import { exchangeHarness, type Harness } from '../domain/exchange-harness.ts'

// Review of RT.R2, finding 3: the keys of a Score reply's pieces and of the dispatcher's steps were kept for good.

let h: Harness
let ingest: Ingest
beforeEach(() => {
  h = exchangeHarness()
  ingest = createIngest(h.db)
})
afterEach(async () => {
  await ingest.close()
  h.close()
})
const DAY = 24 * 60 * 60 * 1000
const STEPS = ['input', 'effort', 'failed', 'session-deleted', 'subagents-new-request']

test('keys of a run or a turn go once it is over and stay while it isn’t, however old', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          run: fc.constantFrom(
            'queued',
            'running',
            'waiting_for_approval',
            'completed',
            'failed',
            'cancelled',
            'interrupted',
            null,
          ),
          turn: fc.constantFrom('pending', 'active', 'completed', 'failed', null),
          pieces: fc.nat(4),
        }),
        { minLength: 1, maxLength: 6 },
      ),
      fc.integer({ min: 0, max: 60 }),
      fc.integer({ min: 1, max: 5 }),
      async (turns, days, batchSize) => {
        await ingest.close()
        h.close()
        h = exchangeHarness()
        ingest = createIngest(h.db)
        const { sqlite } = h.db
        h.ask('lead', 'Go.')
        const { id: root } = sqlite.prepare('SELECT id FROM messages').get() as { id: string }
        // The turn it starts would keep the job at work.
        sqlite.prepare("UPDATE message_runs SET state = 'completed'").run()
        const isOpen = (turn: string | null) => turn === 'pending' || turn === 'active'
        const atWork = turns.some(({ turn }) => isOpen(turn))
        const stays: string[] = []
        const submit = async (source: string, identity: string, kept: boolean) => {
          await ingest.submit({ source, identity, apply: () => [] })
          if (kept) stays.push(identity)
        }
        for (const [at, { run, turn, pieces }] of turns.entries()) {
          if (run)
            sqlite
              .prepare(
                "INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES (?, 'lead', 'score', ?, 'now', 'now')",
              )
              .run(`sr_${at}`, run)
          if (turn)
            sqlite
              .prepare(
                `INSERT INTO message_runs (message_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input,
                   agents, created_at, state) VALUES (?, 'team', 'lead', ?, 1, ?, ?, 'x', '[]', 'now', ?)`,
              )
              .run(`m-${at}`, root, `t-${at}`, root, turn)
          const open = run !== null && ['queued', 'running', 'waiting_for_approval'].includes(run)
          await submit('score:lead', `score:sr_${at}:admitted`, true)
          await submit('score:runs', `score:sr_${at}:end`, true)
          for (let n = 1; n <= pieces; n++) await submit('score:lead', `score:sr_${at}:${n}`, open)
          for (const step of STEPS)
            // What a turn was given is asked after while its job is at work, and a day longer (NEW U3-9a).
            await submit('routing', `${step}:t-${at}`, isOpen(turn) || (step === 'input' && turn !== null && (atWork || days < 1))) // prettier-ignore
        }
        await submit('routing', crypto.randomUUID(), days < 1)
        // Another source is not touched, whatever its keys look like.
        await submit('other', 'score:sr_0:1', true)
        retireIngestKeys(h.db, { batchSize, now: Date.now() + days * DAY + 1000 })
        const left = sqlite.prepare('SELECT identity FROM ingest_keys').all() as {
          identity: string
        }[]
        expect(left.map((row) => row.identity).sort()).toEqual(stays.sort())
      },
    ),
    { numRuns: 40 },
  )
}, 60_000)
