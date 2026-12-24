import { randomBytes } from 'node:crypto'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'
import { endJob } from '../../src/domain/exchanges/decisions.ts'
import { MessageRunSchema } from '../../src/domain/message-runs.ts'
import { insertRoom, retireAgentFromRooms } from '../../src/domain/rooms.ts'
import { queuedTurns } from '../../src/domain/routing-queue.ts'
import { signWebhook } from '../../src/domain/triggers/signature.ts'
import { targetProblem } from '../../src/domain/triggers/trigger-target.ts'
import {
  createTrigger,
  receiveCall,
  updateTrigger,
  type CallResult,
} from '../../src/domain/triggers/triggers.ts'
import { live } from '../../src/domain/triggers/trigger-rows.ts'
import { readWait } from '../../src/domain/triggers/waits.ts'
import { workState } from '../../src/domain/triggers/work-state.ts'
import { HOLDS_LINE_SQL } from '../../src/domain/work/holds-line.ts'
import { originOfTurn } from '../../src/domain/work/origin.ts'
import {
  canStartQueued,
  queuedRooms,
  skipQueued,
  startQueued,
} from '../../src/domain/work/queue.ts'
import { exchangeHarness } from '../domain/exchange-harness.ts'

// RT.U3-16: a trigger goes to one agent or to a team, in any order of calls, repeats, restarts, agents that leave and changes
// of who gets it. Two triggers share the agents and teams.

const PEOPLE = ['builder', 'reviewer']
const TEAMS = ['first', 'second']
type Op =
  | { do: 'call'; trigger: number; id: number }
  | { do: 'target'; trigger: number; to: string }
  | { do: 'turn'; ok: boolean; at: number }
  | { do: 'end' | 'skip'; at: number }
  | { do: 'talk' | 'leave'; who: number }
  | { do: 'archive'; team: number }
  | { do: 'restart' }

function world() {
  const h = exchangeHarness()
  const { db, tick } = h
  const { sqlite } = db
  const seal = sealer(randomBytes(32))
  for (const id of TEAMS) {
    insertRoom(
      sqlite,
      { id, name: id, kind: 'room', leadAgentId: 'lead', members: ['lead'] },
      tick(),
    )
    sqlite
      .prepare(
        "UPDATE rooms SET role = 'team', routing = 'exchanges', team_everyone = ? WHERE id = ?",
      )
      .run(id === 'first' ? 1 : 0, id)
  }
  const triggers = ['agent', 'team'].map((name) =>
    db.tx((tx) => {
      const { trigger, secret } = createTrigger(
        tx,
        seal,
        {
          ...{ name, app: 'Portal', mapping: { ref: 'id' }, template: 'Answer {{id}}' },
          reportBack: { mode: 'off' },
          ...(name === 'agent' ? { agentId: 'builder' } : {}),
        },
        null,
        tick(),
      )
      return { id: trigger.id, secret }
    }),
  )
  const direct = (agentId: string) =>
    sqlite
      .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
      .get(agentId)?.['id'] as string | undefined
  return { h, db, sqlite, tick, seal, triggers, direct }
}

function play(ops: Op[], met: Record<string, number>) {
  const w = world()
  const { h, db, sqlite, tick } = w
  const count = (sql: string) =>
    Number(sqlite.prepare(`SELECT count(*) AS n FROM ${sql}`).get()!['n'])
  const written = () =>
    ['jobs', 'messages', 'message_runs', 'room_queue', 'trigger_waits', 'rooms'].map((table) =>
      count(table),
    )
  /** What each call was answered with, and whose room it was for then. */
  const answers: { key: string; trigger: number; result: CallResult; room: string }[] = []
  const skipped = new Set<string>()
  const own = new Set<string>()
  const left = new Set<string>()
  let said = 0
  /** What the server does at its start, and every 30 s: whatever may start does. */
  const sweep = () => {
    for (const room of queuedRooms(sqlite)) {
      const may = canStartQueued(sqlite, room)
      const before = written()
      db.tx(() => startQueued(sqlite, room, tick()))
      // The quiet look tells the truth: a room it calls busy has nothing written for it, one it calls free has.
      expect(written().join() !== before.join(), room).toBe(may)
    }
  }
  const call = (index: number, webhookId: string) => {
    const { id, secret } = w.triggers[index]!
    const now = Date.parse(tick())
    const at = Math.floor(now / 1000)
    const raw = JSON.stringify({ id: webhookId })
    const signature = signWebhook(secret, webhookId, at, raw)
    return db.tx((tx) =>
      receiveCall(tx, w.seal, id, { id: webhookId, timestamp: String(at), signature }, raw, now),
    ).result
  }
  const roomOf = (result: CallResult) =>
    String(
      (result.status === 200
        ? sqlite.prepare('SELECT room_id FROM jobs WHERE id = ?').get(result.jobId)
        : sqlite.prepare('SELECT room_id FROM room_queue WHERE id = ?').get(result.queueId))?.[
        'room_id'
      ],
    )

  const letGo = ({ trigger, result }: { trigger: number; result: CallResult }) => {
    if (result.status === 200 || skipped.has(result.queueId)) return false
    const wait = readWait(sqlite, w.triggers[trigger]!.id, result.queueId)!
    return !wait.waiting && wait.jobId === null
  }

  const step = (op: Op) => {
    if (op.do === 'call') {
      const key = `${op.trigger}/${op.id}`
      const target = live(sqlite, w.triggers[op.trigger]!.id)
      const problem = targetProblem(sqlite, target)
      const before = written()
      const last = answers.findLast((answer) => answer.key === key)
      // One that Score let go of because its agent left was no work yet: sending it again asks whoever gets the calls now.
      const known = last && !letGo(last) ? last : undefined
      let result: CallResult
      try {
        result = call(op.trigger, `w${op.id}`)
      } catch (error) {
        // Only a target that is gone refuses here, in plain words, and nothing is written for it.
        expect(String(error)).toBe(`HttpError: ${problem} Nothing was started.`)
        expect(known).toBeUndefined()
        expect(written()).toEqual(before)
        met['refused']! += 1
        return
      }
      if (known) {
        // The same call is the same work, also when somebody else gets the trigger's calls by now.
        expect(result.repeated).toBe(true)
        expect(written()).toEqual(before)
        met['repeated']! += 1
        return
      }
      expect(problem).toBeNull()
      const room = roomOf(result)
      expect(room).toBe(
        target.agent_id ? w.direct(target.agent_id) : (target.team_room_id ?? 'first'),
      )
      answers.push({ key, trigger: op.trigger, result, room })
      met[result.status === 200 ? 'started' : 'waited']! += 1
    } else if (op.do === 'target') {
      const change = PEOPLE.includes(op.to) ? { agentId: op.to } : { teamRoomId: op.to }
      const { id } = w.triggers[op.trigger]!
      const before = JSON.stringify(live(sqlite, id))
      try {
        const next = db.tx((tx) => updateTrigger(tx, id, change, null, tick()))
        expect([next.agentId, next.teamRoomId]).toEqual(
          'agentId' in change ? [op.to, null] : [null, op.to],
        )
        expect(next.problem).toBeUndefined()
      } catch (error) {
        expect(String(error)).toMatch(/Choose one of your (agents|teams)\./)
        expect(JSON.stringify(live(sqlite, id))).toBe(before)
      }
    } else if (op.do === 'turn') {
      const ready = queuedTurns(sqlite)
      const turn = ready[op.at % (ready.length || 1)]
      if (turn)
        h.finish(h.start(turn.agent_id, turn.turn_id), 'Done.', op.ok ? 'completed' : 'failed')
    } else if (op.do === 'end') {
      const open = sqlite
        .prepare(
          "SELECT id, room_id FROM jobs WHERE source IS NOT NULL AND state NOT IN ('done', 'closed')",
        )
        .all()
      const job = open[op.at % (open.length || 1)]
      if (!job) return
      db.tx((tx) => endJob(tx, String(job['id']), tick()))
      db.tx((tx) => startQueued(tx, String(job['room_id']), tick()))
    } else if (op.do === 'skip') {
      const rows = sqlite.prepare('SELECT id, room_id FROM room_queue').all()
      const row = rows[op.at % (rows.length || 1)]
      if (!row) return
      skipped.add(String(row['id']))
      db.tx((tx) => skipQueued(tx, String(row['room_id']), String(row['id']), tick()))
    } else if (op.do === 'talk') {
      const room = w.direct(PEOPLE[op.who]!)
      if (!room) return
      const id = `m${++said}`
      own.add(id)
      h.askIn(room, PEOPLE[op.who]!, id)
    } else if (op.do === 'leave') {
      const agentId = PEOPLE[op.who]!
      left.add(agentId)
      db.tx((tx) => {
        retireAgentFromRooms(tx, agentId, tick())
        tx.prepare("UPDATE agent_lifecycle SET state = 'removed' WHERE agent_id = ?").run(agentId)
      })
    } else if (op.do === 'archive')
      sqlite.prepare('UPDATE rooms SET archived = 1 - archived WHERE id = ?').run(TEAMS[op.team]!)
    else sweep()
  }

  const check = () => {
    const ready = new Set(queuedTurns(sqlite).map((turn) => turn.turn_id))
    const pending = sqlite
      .prepare("SELECT * FROM message_runs WHERE state = 'pending' ORDER BY rowid")
      .all()
      .map((row) => MessageRunSchema.parse(row))
    const heads = new Set<string>()
    for (const turn of pending) {
      const mine = own.has(turn.chain_id)
      // Strangers' text is told apart from the person's in both kinds of chat.
      expect(originOfTurn(sqlite, turn.turn_id)).toBe(mine ? 'person' : 'outside')
      if (left.has(turn.agent_id)) continue
      // In an agent's chat the person's line and the calls' line each go on by themselves: the first of each may start.
      const line = `${turn.room_id}/${TEAMS.includes(turn.room_id) ? '' : mine}`
      expect(ready.has(turn.turn_id), line).toBe(!heads.has(line))
      heads.add(line)
    }
    for (const agentId of PEOPLE) {
      const room = w.direct(agentId)
      if (!room) continue
      // One that broke off stays open and gives way (RT.U3-18).
      const open = `source IS NOT NULL AND ${HOLDS_LINE_SQL}`
      expect(count(`jobs j WHERE room_id = '${room}' AND ${open}`)).toBeLessThanOrEqual(1)
      // What a person writes never lands in an outsider's job, nor a call in the person's thread.
      const mixed = `messages m JOIN jobs j ON j.id = m.job_id WHERE m.room_id = '${room}'
        AND m.author_kind = 'you' AND (j.source IS NULL) != (m.id GLOB 'm[0-9]*')`
      expect(count(mixed)).toBe(0)
    }
    for (const { trigger, result, room } of answers) {
      const id = result.status === 200 ? result.jobId! : result.queueId
      const state = workState(sqlite, w.triggers[trigger]!.id, id)
      const waits = count(`room_queue WHERE id = '${id}'`) === 1
      expect(state === 'queued').toBe(waits)
      // Every id it gave out is known for good, whoever gets the calls now; the other trigger never hears of it.
      expect(state).not.toBeNull()
      expect(workState(sqlite, w.triggers[1 - trigger]!.id, id)).toBeNull()
      const job =
        result.status === 200
          ? result.jobId
          : (sqlite.prepare('SELECT job_id FROM trigger_waits WHERE queue_id = ?').get(id)![
              'job_id'
            ] as string | null)
      if (job === null) {
        expect(['queued', 'ended']).toContain(state)
        continue
      }
      const row = sqlite.prepare('SELECT room_id, state FROM jobs WHERE id = ?').get(job)!
      // A call goes to whoever got the trigger's calls when it came, and to nobody else.
      expect(row['room_id']).toBe(room)
      expect(state === 'ended').toBe(['done', 'closed'].includes(String(row['state'])))
    }
  }
  try {
    for (const op of ops) {
      step(op)
      check()
    }
    // Nothing waits for ever for an agent that left: the next look of the server lets go of it.
    sweep()
    for (const { room } of answers) {
      const gone = sqlite
        .prepare("SELECT 1 FROM rooms WHERE id = ? AND kind = 'direct' AND lead_agent_id IS NULL")
        .get(room)
      if (gone) expect(count(`room_queue WHERE room_id = '${room}'`)).toBe(0)
    }
    check()
  } finally {
    h.close()
  }
}

const at = fc.nat({ max: 9 })
const trigger = fc.nat({ max: 1 })
const op: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({ do: fc.constant('call' as const), trigger, id: fc.nat({ max: 7 }) }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('target' as const),
      trigger,
      to: fc.constantFrom(...PEOPLE, ...TEAMS),
    }),
  },
  { weight: 5, arbitrary: fc.record({ do: fc.constant('turn' as const), ok: fc.boolean(), at }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constantFrom('end' as const, 'skip' as const), at }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('talk' as const), who: trigger }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('leave' as const), who: trigger }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('archive' as const), team: trigger }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('restart' as const) }) },
)

test('a call is one piece of work for whoever gets the trigger’s calls then, and for nobody else', () => {
  const met = { started: 0, waited: 0, refused: 0, repeated: 0 }
  fc.assert(
    fc.property(fc.array(op, { minLength: 5, maxLength: 40, size: 'max' }), (ops) =>
      play(ops, met),
    ),
    { numRuns: 60 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(10)
}, 60_000)
