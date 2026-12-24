import fc from 'fast-check'
import { expect, test } from 'vitest'
import { skipQueued } from '../../../src/domain/work/queue.ts'
import { TRIGGER, keyOf, workWorld, type WorkWorld } from './work-helpers.ts'

// RT.R5-2, invariants R5-2a to R5-2d: trigger calls, repeating jobs and tasks for the same three chats, in any order.

const CHATS = ['team', 'other', 'dm']
const AGENT_OF = ['builder', 'reviewer', 'builder', 'designer']

type Op =
  | { do: 'trigger' | 'skip' | 'end' | 'unwant'; chat: number }
  | { do: 'fire' | 'task' | 'switch' | 'unready'; which: number; chat: number }
  | { do: 'turn'; agent: string; ok: boolean }
  | { do: 'talk' }

function player(w: WorkWorld) {
  AGENT_OF.forEach((agentId, i) => {
    w.jobs.set(`rj_${i}`, { agentId, on: true })
    w.tasks.set(`st_${i}`, { agentId, status: 'todo', tries: 0 })
  })
  let n = 0
  const taken: { key: string; roomId: string }[] = []
  const refused = new Map<string, string>()

  const take = (...args: Parameters<WorkWorld['call']>) => {
    const call = w.call(...args)
    const running = [...w.tasks.values()].filter((task) => task.status === 'running').length
    try {
      w.take(call)
      // A try that was refused, dropped or skipped before may come again under its number: it counts as this one now.
      refused.delete(keyOf(call))
      w.dropped.delete(keyOf(call))
      const earlier = taken.findIndex((other) => other.key === keyOf(call))
      if (earlier >= 0) taken.splice(earlier, 1)
      taken.push({ key: keyOf(call), roomId: call.roomId })
    } catch (error) {
      refused.set(keyOf(call), String(error))
      // A refusal writes nothing, so the caller may go on in its own transaction.
      expect([...w.tasks.values()].filter((task) => task.status === 'running').length).toBe(running)
    }
  }
  /** Work of which nothing runs any more is settled, as R5-3 and R5-5 do after the last turn. */
  const settle = () => {
    for (const work of [...w.begun]) {
      const live = w.db.sqlite
        .prepare("SELECT 1 FROM message_runs WHERE chain_id = ? AND state IN ('pending', 'active')")
        .get(work.messageId)
      if (live || work.kind === 'trigger') continue
      const task = w.tasks.get(work.key.split('/')[0]!)
      const last = w.begun.findLast((other) => other.key.startsWith(work.key.split('/')[0]!))
      if (task?.status === 'running' && last === work) task.status = 'ended'
      w.settle(work.jobId)
    }
  }
  const step = (op: Op) => {
    const chat = CHATS['chat' in op ? op.chat : 0]!
    if (op.do === 'trigger') take('trigger', TRIGGER, `w${++n}`, chat)
    else if (op.do === 'fire') take('schedule', `rj_${op.which}`, `d${++n}`, chat)
    else if (op.do === 'task') {
      const id = `st_${op.which}`
      const task = w.tasks.get(id)!
      if (
        task.status === 'running' ||
        CHATS.some((room) => w.waiting(room).some((row) => row.trigger_id === id))
      )
        return
      task.status = 'ready'
      take('task', id, String(task.tries + 1), chat)
    } else if (op.do === 'switch')
      w.jobs.get(`rj_${op.which}`)!.on = !w.jobs.get(`rj_${op.which}`)!.on
    else if (op.do === 'unready') {
      const task = w.tasks.get(`st_${op.which}`)!
      if (task.status === 'ready') task.status = 'todo'
    } else if (op.do === 'unwant') {
      // Whatever waits first there is turned off, or taken back.
      const id = w.waiting(chat)[0]?.trigger_id ?? ''
      if (w.jobs.has(id)) w.jobs.get(id)!.on = false
      if (w.tasks.has(id)) w.tasks.get(id)!.status = 'todo'
    } else if (op.do === 'skip') {
      const row = w.waiting(chat)[0]
      if (row) w.db.tx((sqlite) => skipQueued(sqlite, chat, row.id, w.tick(), { kinds: w.kinds }))
    } else if (op.do === 'end') for (const id of w.active(chat)) w.stop(id)
    else if (op.do === 'talk') w.h.ask('lead', 'By the way.')
    else if (op.do === 'turn' && w.h.pending().some((turn) => turn.agent_id === op.agent)) {
      w.h.finish(w.h.start(op.agent), 'Done.', op.ok ? 'completed' : 'failed')
      // The server looks after every turn whether the chat is free (RT.U3-18).
      for (const roomId of CHATS) w.next(roomId)
    }
    settle()
  }
  const check = () => {
    // In a Direct chat only a trigger's call has a job of its own, and those wait for each other (RT.U3-16).
    for (const roomId of CHATS) expect(w.holding(roomId).length, roomId).toBeLessThanOrEqual(1)
    const started = w.begun.map((work) => work.key)
    expect(new Set(started).size).toBe(started.length)
    const waiting = CHATS.flatMap((room) => w.waiting(room)).map(
      (row) => `${row.trigger_id}/${row.webhook_id}`,
    )
    for (const { key } of taken) {
      const places = [started, waiting, [...w.dropped.keys()]].filter((list) => list.includes(key))
      expect(places.length, key).toBe(1)
    }
    for (const key of refused.keys()) expect(started).not.toContain(key)
    for (const roomId of CHATS)
      for (const calls of roomId === 'dm' ? [true, false] : [null]) {
        const order = w.begun
          .filter((work) => work.roomId === roomId)
          .filter((work) => calls === null || (work.kind === 'trigger') === calls)
          .map((work) => work.key)
        expect(order).toEqual(taken.map((call) => call.key).filter((key) => order.includes(key)))
      }
    // Nothing but a call waits there: the person's talk and the other work go on beside one.
    for (const row of w.waiting('dm')) {
      expect(row.trigger_id).toBe(TRIGGER)
      expect(w.holding('dm')).toHaveLength(1)
    }
  }
  return { step, check, refused }
}

const chat = fc.nat({ max: 2 })
const which = fc.nat({ max: AGENT_OF.length - 1 })
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 1, arbitrary: fc.record({ do: fc.constant('trigger' as const), chat }) },
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constantFrom('fire' as const, 'task' as const),
      ...{ which, chat },
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constantFrom('switch' as const, 'unready' as const),
      ...{ which, chat },
    }),
  },
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('turn' as const),
      agent: fc.constantFrom('lead', 'builder', 'reviewer', 'designer'),
      ok: fc.boolean(),
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constantFrom('skip' as const, 'end' as const, 'unwant' as const),
      chat,
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('talk' as const) }) },
)

test('one job per group chat, each call at most once and in order, none that is unwanted, and no chat stays busy', () => {
  // That the interesting cases come up at all.
  const met = { waited: 0, unwanted: 0, skipped: 0 }
  fc.assert(
    fc.property(fc.array(op, { minLength: 5, maxLength: 40, size: 'max' }), (ops) => {
      const w = workWorld()
      try {
        const { step, check, refused } = player(w)
        for (const one of ops) {
          const unwanted = [
            ...[...w.jobs].filter(([, job]) => !job.on).map(([id]) => id),
            ...[...w.tasks].filter(([, task]) => task.status === 'todo').map(([id]) => id),
          ]
          const before = w.begun.length
          step(one)
          if (w.waiting('team').length + w.waiting('other').length > 0) met.waited += 1
          // These two change what is wanted themselves.
          if (one.do !== 'switch' && one.do !== 'task')
            for (const work of w.begun.slice(before))
              expect(unwanted).not.toContain(work.key.split('/')[0])
          check()
        }
        for (const why of w.dropped.values()) met[why === 'skipped' ? 'skipped' : 'unwanted'] += 1
        for (const reason of refused.values()) expect(reason).toMatch(/^HttpError: \S/)
        // Left alone but for the turns; only a trigger's job needs the person (its trigger doesn't close it).
        for (let round = 0; round < 200; round += 1) {
          const turn = w.h.pending()[0]
          if (turn) step({ do: 'turn', agent: turn.agent_id, ok: round % 3 !== 0 })
          else {
            const held = CHATS.filter((room) => w.active(room).length)
            if (!held.length) break
            for (const room of held) {
              const kinds = w.begun.filter((work) => w.active(room).includes(work.jobId))
              expect([...new Set(kinds.map((work) => work.kind))]).toEqual(['trigger'])
              step({ do: 'end', chat: CHATS.indexOf(room) })
            }
          }
          check()
        }
        expect(CHATS.flatMap((room) => w.active(room))).toEqual([])
        expect(CHATS.flatMap((room) => w.waiting(room))).toEqual([])
      } finally {
        w.close()
      }
    }),
    { numRuns: 60 },
  )
  expect(Math.min(met.waited, met.unwanted, met.skipped), JSON.stringify(met)).toBeGreaterThan(2)
}, 60_000)
