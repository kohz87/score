import { randomBytes } from 'node:crypto'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'
import { endJob, stopJob } from '../../src/domain/exchanges/decisions.ts'
import { closeRunQuestions, requestRunQuestion } from '../../src/domain/questions.ts'
import { retryReply } from '../../src/domain/message-runs.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { queuedTurns } from '../../src/domain/routing-queue.ts'
import { signWebhook } from '../../src/domain/triggers/signature.ts'
import { createTrigger, receiveCall } from '../../src/domain/triggers/triggers.ts'
import { queuedRooms, startQueued } from '../../src/domain/work/queue.ts'
import { HttpError } from '../../src/errors.ts'
import { exchangeHarness, type Running } from '../domain/exchange-harness.ts'

// RT.U3-18: calls of an agent and of a team that end in every way there is, in any order. What holds a line is worked out here
// from what happened, not from the server's own condition.

type End = 'completed' | 'failed' | 'interrupted' | 'cancelled'
type Op =
  | { do: 'call'; trigger: number; id: number }
  | { do: 'begin' | 'ask' | 'again' | 'stop' | 'close' | 'cap'; at: number }
  | { do: 'finish'; at: number; end: End; pass: boolean }
  | { do: 'talk' | 'restart' }

const TEAM = 'crew'
const LIVE = "state IN ('pending', 'active')"

function world() {
  const h = exchangeHarness()
  const { db, tick } = h
  const { sqlite } = db
  const seal = sealer(randomBytes(32))
  insertRoom(
    sqlite,
    { id: TEAM, name: TEAM, kind: 'room', leadAgentId: 'lead', members: ['lead', 'reviewer'] },
    tick(),
  )
  sqlite.prepare("UPDATE rooms SET role = 'team', routing = 'exchanges' WHERE id = ?").run(TEAM)
  const triggers = [{ agentId: 'builder' }, { teamRoomId: TEAM }].map((who) =>
    db.tx((tx) => {
      const { trigger, secret } = createTrigger(
        tx,
        seal,
        {
          ...{ name: 'Ask', app: 'Portal', mapping: { ref: 'id' }, template: 'Answer {{id}}' },
          ...{ reportBack: { mode: 'off' }, ...who },
        },
        null,
        tick(),
      )
      return { id: trigger.id, secret }
    }),
  )
  return { h, db, sqlite, tick, seal, triggers }
}

function play(ops: Op[], met: Record<string, number>) {
  const { h, db, sqlite, tick, seal, triggers } = world()
  const all = (sql: string, ...values: string[]) => sqlite.prepare(sql).all(...values)
  const running = new Map<string, Running & { jobId: string; line: string }>()
  /** How the job's last turn ended, by what was done to it here. */
  const broke = new Map<string, boolean>()
  const calls = new Set<string>()
  let said = 0
  const roomOf = (jobId: string) =>
    String(all('SELECT room_id FROM jobs WHERE id = ?', jobId)[0]!['room_id'])
  const openCalls = (): string[] =>
    all("SELECT id FROM jobs WHERE source IS NOT NULL AND state NOT IN ('done', 'closed')").map(
      (row) => String(row['id']),
    )
  const pick = <T>(list: T[], at: number): T | undefined => list[at % (list.length || 1)]
  /** What the server does after each event, and when it starts. */
  const look = () => {
    for (const room of queuedRooms(sqlite)) db.tx((tx) => startQueued(tx, room, tick()))
  }
  /** The person may press where it is refused: nothing is written then. */
  const press = (work: () => void) => {
    try {
      work()
      return true
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError)
      return false
    }
  }
  const finish = (turn: Running, end: End) => {
    const { jobId } = running.get(turn.runId)!
    db.tx((tx) => closeRunQuestions(tx, turn.runId, tick()))
    h.finish(turn, end === 'completed' ? 'Done.' : '', end)
    running.delete(turn.runId)
    broke.set(jobId, end !== 'completed')
    met[end]! += 1
  }
  const begin = (at: number) => {
    const turn = pick(queuedTurns(sqlite), at)
    if (!turn) return
    const jobId = turn.job_id!
    const call = all('SELECT 1 FROM jobs WHERE id = ? AND source IS NOT NULL', jobId).length > 0
    const line = `${turn.room_id}/${turn.agent_id}/${turn.room_id === TEAM ? '' : call}`
    // At most one turn of an agent runs in a chat; beside the person's own talk in its direct chat, one of the calls.
    expect([...running.values()].map((other) => other.line)).not.toContain(line)
    const started = h.start(turn.agent_id, turn.turn_id)
    running.set(started.runId, { ...started, jobId, line })
  }
  const stopped = (runs: { runId: string }[]) => {
    for (const { runId } of runs) finish(running.get(runId)!, 'cancelled')
  }

  const step = (op: Op) => {
    if (op.do === 'call') {
      const { id, secret } = triggers[op.trigger]!
      const webhookId = `w${op.id}`
      const now = Date.parse(tick())
      const at = Math.floor(now / 1000)
      const raw = JSON.stringify({ id: webhookId })
      const signature = signWebhook(secret, webhookId, at, raw)
      db.tx((tx) =>
        receiveCall(tx, seal, id, { id: webhookId, timestamp: String(at), signature }, raw, now),
      )
      calls.add(`${id}/${webhookId}`)
    } else if (op.do === 'begin') begin(op.at)
    else if (op.do === 'finish') {
      const turn = pick([...running.values()], op.at)
      if (!turn) return
      if (op.pass && turn.agentId === 'lead' && roomOf(turn.jobId) === TEAM) {
        h.act(turn, { action: 'ask', to: 'reviewer', question: 'Is it right?' })
        met['passed']! += 1
      }
      finish(turn, op.end)
    } else if (op.do === 'ask') {
      const turn = pick([...running.values()], op.at)
      if (!turn) return
      met['asked']! += 1
      sqlite.prepare("UPDATE runs SET status = 'waiting_for_approval' WHERE id = ?").run(turn.runId)
      const question = { question: 'Which one?', options: [], multiSelect: false, expiresAt: null }
      const whose = { profile: turn.agentId, runId: turn.runId, promptId: 'p', generation: null }
      requestRunQuestion(sqlite, { ...whose, ...question }, tick())
    } else if (op.do === 'again') {
      const jobId = pick(openCalls(), op.at)
      if (!jobId) return
      const paused = all(
        "SELECT id FROM exchanges WHERE job_id = ? AND pause_reason = 'turn_failed'",
        jobId,
      )[0]
      const last = all(
        `SELECT t.message_id FROM message_runs t JOIN runs r ON r.id = t.run_id JOIN messages m ON m.id = t.message_id
         WHERE t.job_id = ? AND r.status != 'completed' ORDER BY m.rowid DESC LIMIT 1`,
        jobId,
      )[0]
      if (paused) {
        if (press(() => h.decide(String(paused['id']), { option: 'retry' }))) met['again']! += 1
      } else if (broke.get(jobId) && last) {
        const [room, reply] = [roomOf(jobId), String(last['message_id'])]
        if (press(() => db.tx((tx) => retryReply(tx, room, reply, `n${++said}`, tick())))) {
          met['again']! += 1
          const later = [...running.values()].some(({ line }) => line.startsWith(room))
          if (later) met['againBehind']! += 1
        }
      }
    } else if (op.do === 'stop') {
      const jobId = pick(openCalls(), op.at)
      if (!jobId) return
      const queued = all(`SELECT 1 FROM message_runs WHERE job_id = ? AND ${LIVE}`, jobId).length
      const { running: runs } = db.tx((tx) => stopJob(tx, jobId, tick()))
      stopped(runs)
      if (queued) broke.set(jobId, true)
    } else if (op.do === 'close') {
      const jobId = pick(openCalls(), op.at)
      if (jobId) stopped(db.tx((tx) => endJob(tx, jobId, tick())).running)
    } else if (op.do === 'cap') {
      const jobId = pick(openCalls(), op.at)
      if (jobId) sqlite.prepare('UPDATE jobs SET spend_cap_usd = 0.000001 WHERE id = ?').run(jobId)
    } else if (op.do === 'talk') {
      const room = all("SELECT id FROM rooms WHERE kind = 'direct'")[0]
      if (room) h.askIn(String(room['id']), 'builder', `mine${++said}`)
    } else if (op.do === 'restart')
      for (const turn of [...running.values()]) finish(turn, 'interrupted')
  }

  const check = () => {
    // Not lost and not there twice: a call waits, or is one job, and never both.
    for (const key of calls) {
      const [trigger, webhook] = key.split('/') as [string, string]
      const waits = all(
        'SELECT 1 FROM room_queue WHERE trigger_id = ? AND webhook_id = ?',
        trigger,
        webhook,
      )
      const jobs = all(
        `SELECT id FROM jobs WHERE json_extract(source, '$.triggerId') = ? AND json_extract(source, '$.ref') = ?`,
        trigger,
        webhook,
      )
      expect(waits.length + jobs.length, key).toBe(1)
      // Its own words were answered well at most once.
      const answers = `SELECT 1 FROM message_runs t JOIN runs r ON r.id = t.run_id AND r.status = 'completed'
        WHERE t.job_id = ? AND t.hop = 0`
      for (const job of jobs)
        expect(all(answers, String(job['id'])).length, key).toBeLessThanOrEqual(1)
    }
    // Whoever waits, waits for something that goes on, asks, or was answered well: never for a job that only Try again moves.
    for (const { room_id: room } of all('SELECT DISTINCT room_id FROM room_queue')) {
      met['waited']! += 1
      const holds = openCalls().filter((jobId) => {
        if (roomOf(jobId) !== room) return false
        if (all(`SELECT 1 FROM message_runs WHERE job_id = ? AND ${LIVE}`, jobId).length)
          return true
        const paused = "SELECT 1 FROM exchanges WHERE job_id = ? AND held IS NOT NULL AND state != 'stopped'" // prettier-ignore
        return !broke.get(jobId) && !all(paused, jobId).length
      })
      expect(holds, String(room)).not.toEqual([])
    }
    // No line of turns stands still: where turns are queued, one runs or may begin.
    const ready = new Set(queuedTurns(sqlite).map((turn) => `${turn.room_id}/${turn.agent_id}`))
    const busy = new Set([...running.values()].map(({ line }) => line.split('/', 2).join('/')))
    for (const turn of all("SELECT room_id, agent_id FROM message_runs WHERE state = 'pending'")) {
      const line = `${String(turn['room_id'])}/${String(turn['agent_id'])}`
      expect(ready.has(line) || busy.has(line), line).toBe(true)
    }
  }
  const go = (op: Op) => {
    step(op)
    look()
    check()
  }
  try {
    for (const op of ops) go(op)
    // From here every turn breaks off and nobody presses anything: every call still gets its turn.
    sqlite.exec("UPDATE jobs SET state = 'closed' WHERE source IS NOT NULL AND state = 'waiting_on_you'") // prettier-ignore
    look()
    for (let i = 0; i < 200 && all(`SELECT 1 FROM message_runs WHERE ${LIVE}`).length; i += 1) {
      go({ do: 'begin', at: 0 })
      go({ do: 'finish', at: 0, end: 'failed', pass: false })
    }
    expect(all('SELECT 1 FROM room_queue')).toEqual([])
  } finally {
    h.close()
  }
}

const at = fc.nat({ max: 9 })
const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('call' as const),
      ...{ trigger: fc.nat({ max: 1 }), id: fc.nat({ max: 6 }) },
    }),
  },
  { weight: 9, arbitrary: fc.record({ do: fc.constant('begin' as const), at }) },
  {
    weight: 8,
    arbitrary: fc.record({
      ...{ do: fc.constant('finish' as const), at, pass: fc.boolean() },
      end: fc.constantFrom<End[]>('completed', 'failed', 'interrupted', 'cancelled'),
    }),
  },
  { weight: 5, arbitrary: fc.record({ do: fc.constant('again' as const), at }) },
  {
    weight: 4,
    arbitrary: fc.record({ do: fc.constantFrom<('ask' | 'stop' | 'close' | 'cap')[]>('ask', 'stop', 'close', 'cap'), at }), // prettier-ignore
  },
  { weight: 3, arbitrary: fc.record({ do: fc.constantFrom<('talk' | 'restart')[]>('talk', 'restart') }) }, // prettier-ignore
)

test('a call that broke off gives way; none is lost, answered twice, or left behind one that only Try again moves', () => {
  const met: Record<string, number> = {
    ...{ completed: 0, failed: 0, interrupted: 0, cancelled: 0 },
    ...{ passed: 0, asked: 0, again: 0, againBehind: 0, waited: 0 },
  }
  fc.assert(
    fc.property(fc.array(op, { minLength: 8, maxLength: 60, size: 'max' }), (ops) =>
      play(ops, met),
    ),
    { numRuns: 80 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 90_000)
