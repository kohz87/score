import type { ExchangeAction } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { jobRunInput } from '../../src/domain/exchanges/context.ts'
import { setJobTurnLimit } from '../../src/domain/exchanges/job-limits.ts'
import { MessageRunSchema } from '../../src/domain/message-runs.ts'
import { agentText } from '../../src/domain/message-text.ts'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { redact, redactBounded } from '../../src/redact.ts'
import { AGENTS, exchangeHarness, type Harness, type Running } from './exchange-harness.ts'

// Decision 197: agents in a room talk without a turn limit. These runs never finish by themselves: every agent always
// passes the work on, whatever it was asked.

let h: Harness
beforeEach(() => {
  h = exchangeHarness()
})
afterEach(() => h.close())

const others = (me: string) => AGENTS.filter((id) => id !== me)
/** Something this turn may do that keeps the talk going; `pick` chooses. */
function passOn(turn: Running, pick: number): ExchangeAction {
  const row = h.db.sqlite
    .prepare(
      `SELECT x.kind, x.to_agent_id AS "to", x.state FROM message_runs mr JOIN exchanges x ON x.id = mr.exchange_id
       WHERE mr.turn_id = ?`,
    )
    .get(turn.turnId) as { kind: string; to: string; state: string } | undefined
  const to = others(turn.agentId)[pick % 3]!
  if (row?.kind === 'review' && row.to === turn.agentId && row.state === 'live')
    return { action: pick % 2 ? 'send_back' : 'approve', note: `Verdict ${pick}` }
  const holder = (
    h.db.sqlite.prepare('SELECT holder_agent_id AS id FROM jobs WHERE id = ?').get(h.job()) as {
      id: string
    }
  ).id
  if (pick % 3 === 0 && holder === turn.agentId) return { action: 'review', to, note: 'Look.' }
  return { action: 'handoff', to, note: `Yours ${pick}` }
}
const waiting = () => h.pending().map((turn) => turn.agent_id)
const oneTurn = (pick: number) => {
  const turn = h.start(waiting()[0]!)
  h.act(turn, passOn(turn, pick))
  h.finish(turn, `Said ${pick}`)
}
const picks = (min: number, max: number) =>
  fc.array(fc.nat(1000), { minLength: min, maxLength: max })

test('NT-1: with no limit no number of turns pauses a job, and "no limit" is stored as nothing', () => {
  fc.assert(
    fc.property(picks(60, 90), (run) => {
      h.close()
      h = exchangeHarness()
      h.ask('lead', 'Talk it over.')
      for (const pick of run) {
        oneTurn(pick)
        // An author may leave a review it was sent; that is a stall for the person, never a turn limit.
        for (const x of h.exchanges())
          expect(['exchange_budget', 'job_limit']).not.toContain(x.pause?.reason)
        if (!h.pending().length) h.ask('lead', 'Go on.')
      }
      expect(h.jobView()).toMatchObject({
        jobTurnLimit: null,
        exchangeBudget: null,
        turnsUsed: null,
      })
      expect(new Set(h.exchanges().map((x) => x.budget))).toEqual(new Set([null]))
    }),
    { numRuns: 8 },
  )
})

test('NT-2: after Stop nothing is queued and no turn that still ends starts another, whatever was running', () => {
  fc.assert(
    fc.property(
      picks(1, 40),
      fc.uniqueArray(fc.constantFrom(...AGENTS), { maxLength: 4 }),
      fc.nat(4),
      picks(5, 5),
      (run, asked, inFlight, late) => {
        h.close()
        h = exchangeHarness()
        h.ask('lead', 'Talk it over.')
        for (const pick of run) {
          oneTurn(pick)
          if (!h.pending().length) h.ask('lead', 'Go on.')
        }
        // The person's own turns run beside the agents'.
        for (const id of asked) h.ask(id, 'And you?')
        const running: Running[] = []
        for (const id of [...new Set(waiting())].slice(0, inFlight)) running.push(h.start(id))
        // Some have already said what happens next, some say it only after Stop.
        running.forEach((turn, at) => {
          if (late[at]! % 2) h.act(turn, passOn(turn, late[at]!))
        })
        const stopped = h.stopJob()
        expect(stopped.running.map((one) => one.runId).sort()).toEqual(
          running.map((one) => one.runId).sort(),
        )
        expect(h.pending()).toEqual([])
        running.forEach((turn, at) => {
          if (!(late[at]! % 2)) h.act(turn, passOn(turn, late[at]!))
          h.finish(turn, 'Done anyway.')
          expect(h.pending()).toEqual([])
        })
        expect(h.jobRow().state).toBe('waiting_on_you')
      },
    ),
    { numRuns: 60 },
  )
}, 120_000)

test('NT-3: a limit set while the job runs allows exactly that many more turns; taken off, the talk goes on', () => {
  fc.assert(
    fc.property(fc.nat(25), fc.integer({ min: 1, max: 12 }), (before, limit) => {
      h.close()
      h = exchangeHarness()
      h.ask('lead', 'Talk it over.')
      // Hand-offs only: nothing else may end or pause this talk.
      const handOff = () => {
        const turn = h.start(waiting()[0]!)
        h.act(turn, { action: 'handoff', to: others(turn.agentId)[0]!, note: 'Yours.' })
        h.finish(turn, 'Passed on.')
      }
      for (let at = 0; at <= before; at++) handOff()
      h.db.tx((sqlite) => setJobTurnLimit(sqlite, h.job(), limit, h.tick()))
      let more = 0
      while (h.pending().length && more <= limit + 1) {
        handOff()
        more++
      }
      // The turn queued before the limit was set, then `limit` new ones.
      expect(more).toBe(limit + 1)
      expect(h.jobView()).toMatchObject({ jobTurnLimit: limit, turnsUsed: limit, needsYou: true })
      h.db.tx((sqlite) => setJobTurnLimit(sqlite, h.job(), null, h.tick()))
      expect(h.pending()).toHaveLength(1)
      for (let at = 0; at < limit * 2; at++) handOff()
      expect(h.jobView()).toMatchObject({ jobTurnLimit: null, needsYou: false, state: 'working' })
    }),
    { numRuns: 25 },
  )
})

/** What a turn was told before only the newest messages were read: every one since its last turn, then cut to 8 KiB. */
function toldBefore(turnId: string): string[] {
  const turn = MessageRunSchema.parse(
    h.db.sqlite.prepare('SELECT * FROM message_runs WHERE turn_id = ?').get(turnId),
  )
  const all = h.db.sqlite
    .prepare(
      'SELECT * FROM messages WHERE job_id = ? AND deleted_at IS NULL AND streaming = 0 AND id != ? ORDER BY created_at, id',
    )
    .all(h.job(), turn.hop === 0 ? turn.parent_message_id : '')
    .map(messageFromRow)
  const last = h.db.sqlite
    .prepare(
      `SELECT m.created_at AS at FROM message_runs mr JOIN messages m ON m.id = mr.message_id
       WHERE mr.job_id = ? AND mr.agent_id = ? AND mr.state = 'completed' ORDER BY m.created_at DESC LIMIT 1`,
    )
    .get(h.job(), turn.agent_id) as { at: string } | undefined
  const since = last ? all.filter((message) => message.createdAt > last.at) : all
  const picked = last || since.length <= 11 ? since : [since[0]!, ...since.slice(-10)]
  const lines = picked.map(
    (message) =>
      `${message.author.kind === 'you' ? 'you' : message.author.agentId}: ${redact(agentText(message.parts))}`,
  )
  const kept: string[] = []
  let size = 0
  for (const line of lines.toReversed()) {
    const bounded = redactBounded(line, 8192)
    if (size + bounded.length > 8192 && kept.length) break
    kept.unshift(bounded)
    size += bounded.length + 1
  }
  const dropped = lines.length - kept.length
  return dropped ? [`(${dropped} earlier messages left out)`, ...kept] : kept
}

test('NT-4: a turn is told what it was told before, never more than 8 KiB of the talk, and the counts stay right', () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.nat(1000), fc.constantFrom(1, 40, 900, 5000)), {
        minLength: 1,
        maxLength: 45,
      }),
      (run) => {
        h.close()
        h = exchangeHarness()
        h.ask('lead', 'Talk it over.')
        for (const [pick, size] of run) {
          const row = MessageRunSchema.parse(
            h.db.sqlite.prepare("SELECT * FROM message_runs WHERE state = 'pending'").get(),
          )
          const told = jobRunInput(h.db.sqlite, row, { coding: false })
          const part = told.split('In this job since your last turn:\n')[1] ?? ''
          const before = toldBefore(row.turn_id)
          expect(part).toBe(before.length ? [...before, '', row.input].join('\n') : '')
          expect(part.length).toBeLessThan(8192 + 100 + row.input.length)
          const turn = h.start(row.agent_id)
          h.act(turn, passOn(turn, pick))
          h.finish(turn, 'word '.repeat(size))
          if (!h.pending().length) h.ask('lead', 'Go on.')
        }
        const real = h.db.sqlite
          .prepare(
            `SELECT count(*) AS n, max(created_at) AS last, sum(author_kind = 'agent') AS unread
             FROM messages WHERE job_id = ? AND deleted_at IS NULL`,
          )
          .get(h.job()) as { n: number; last: string; unread: number }
        expect(h.jobView()).toMatchObject({
          messageCount: real.n,
          lastMessageAt: real.last,
          unread: real.unread,
        })
      },
    ),
    { numRuns: 25 },
  )
})

test('the message count follows every way a message comes, goes, moves and comes back', () => {
  const { sqlite } = h.db
  sqlite
    .prepare(
      `INSERT INTO jobs (id, room_id, title, session_scheme, created_at, updated_at)
       VALUES ('second', 'team', 'Second', 'job', 'now', 'now')`,
    )
    .run()
  const jobs = [h.job(), 'second']
  fc.assert(
    fc.property(
      fc.array(
        fc.tuple(fc.constantFrom('add', 'hide', 'show', 'move', 'delete'), fc.nat(5), fc.nat(1)),
        { maxLength: 40 },
      ),
      (steps) => {
        for (const [what, at, to] of steps) {
          const id = `c${at}`
          if (what === 'add')
            sqlite
              .prepare(
                `INSERT INTO messages (id, room_id, author_kind, "to", parts, refs, streaming, created_at, updated_at, job_id)
                 VALUES (?, 'team', 'you', '[]', '[]', '[]', 0, ?, 'now', ?) ON CONFLICT DO NOTHING`,
              )
              .run(id, h.tick(), to ? 'second' : null)
          if (what === 'hide')
            sqlite.prepare("UPDATE messages SET deleted_at = 'now' WHERE id = ?").run(id)
          if (what === 'show')
            sqlite.prepare('UPDATE messages SET deleted_at = NULL WHERE id = ?').run(id)
          if (what === 'move')
            sqlite.prepare('UPDATE messages SET job_id = ? WHERE id = ?').run(jobs[to]!, id)
          if (what === 'delete') sqlite.prepare('DELETE FROM messages WHERE id = ?').run(id)
          for (const job of jobs)
            expect(
              sqlite
                .prepare(
                  `SELECT message_count = (SELECT count(*) FROM messages WHERE job_id = jobs.id AND deleted_at IS NULL) AS ok
                   FROM jobs WHERE id = ?`,
                )
                .get(job),
            ).toEqual({ ok: 1 })
        }
      },
    ),
    { numRuns: 60 },
  )
})
