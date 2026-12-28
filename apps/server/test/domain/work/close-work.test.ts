import { afterEach, beforeEach, expect, test } from 'vitest'
import { emptyOrders, endGoal } from '../../../src/domain/goals/acts.ts'
import { finishGoal } from '../../../src/domain/goals/door.ts'
import { writeOrders } from '../../../src/domain/goals/store.ts'
import { reportBackOf, startReportBack } from '../../../src/domain/triggers/report-back.ts'
import { closeWork } from '../../../src/domain/work/close-work.ts'
import { TRIGGER, workWorld, type WorkWorld } from './work-helpers.ts'

// RT.R5-2: the job of a repeating job or a task closes by itself, so the chat's next call starts with nobody there.

let w: WorkWorld
beforeEach(() => {
  w = workWorld()
  w.jobs.set('rj_1', { agentId: 'builder', on: true })
  w.tasks.set('st_1', { agentId: 'builder', status: 'ready', tries: 0 })
})
afterEach(() => w.close())

const fire = (callId: string) => w.take(w.call('schedule', 'rj_1', callId, 'team'))
function begin(callId = 'd1'): string {
  const taken = fire(callId)
  if (!taken.started) throw new Error('It waits.')
  return taken.jobId
}
const close = (jobId: string) => closeWork(w.db.sqlite, jobId, w.tick())

test.each(['completed', 'failed', 'cancelled'])(
  'two fires in one group chat, the first one %s: the second starts by itself',
  (ending) => {
    const first = begin()
    expect(fire('d2').started).toBe(false)
    w.h.finish(w.h.start('builder'), 'Done.', ending)
    expect(w.begun).toHaveLength(1)
    expect(w.settle(first)).not.toEqual([])
    expect(w.state(first)).toBe('closed')
    expect(w.begun.map((work) => work.key)).toEqual(['rj_1/d1', 'rj_1/d2'])
    expect(w.waiting('team')).toEqual([])
  },
)

test('a turn that never started, and Stop job, free the chat too', () => {
  const first = begin()
  fire('d2')
  fire('d3')
  w.stop(first)
  const second = w.begun[1]!.jobId
  w.db.sqlite
    .prepare("UPDATE message_runs SET state = 'failed' WHERE job_id = ? AND state = 'pending'")
    .run(second)
  w.settle(second)
  expect(w.begun.map((work) => work.key)).toEqual(['rj_1/d1', 'rj_1/d2', 'rj_1/d3'])
})

test('the turn that is ending may be named: it still counts as running', () => {
  const jobId = begin()
  const turn = w.h.start('builder')
  expect(close(jobId)).toEqual([])
  expect(closeWork(w.db.sqlite, jobId, w.tick(), turn.turnId)).not.toEqual([])
  expect(w.state(jobId)).toBe('closed')
})

test.each(['its person', 'its runner'])(
  'a goal at work keeps its chat open until %s ends it',
  (who) => {
    const jobId = begin()
    const now = w.tick()
    w.h.finish(w.h.start('builder'), 'Done.')
    w.db.sqlite
      .prepare(
        `INSERT INTO goals (id, room_id, job_id, message_id, state, started_at, created_at, updated_at)
       VALUES ('g', 'team', ?1, 'm', 'running', ?2, ?2, ?2)`,
      )
      .run(jobId, now)
    expect(close(jobId)).toEqual([])
    const orders = emptyOrders('Tidy', 'builder')
    writeOrders(w.db.sqlite, 'g', orders, now)
    if (who === 'its person') endGoal(w.db.sqlite, 'g', now)
    else finishGoal(w.db.sqlite, 'g', { met: false, note: null }, now)
    expect(w.state(jobId)).toBe('closed')
  },
)

test('a hand-off keeps the job open until its work is back', () => {
  const jobId = begin()
  const turn = w.h.start('builder')
  w.h.act(turn, { action: 'handoff', to: 'reviewer', note: 'Look at this.' })
  w.h.finish(turn, 'Asking reviewer.')
  expect(close(jobId)).toEqual([])
  w.h.finish(w.h.start('reviewer'), 'Looks right.')
  while (w.h.pending().length) w.h.finish(w.h.start(w.h.pending()[0]!.agent_id), 'Thank you.')
  expect(close(jobId)).not.toEqual([])
})

test('a hand-off that failed waits for the person, and so does its job', () => {
  const jobId = begin()
  const turn = w.h.start('builder')
  w.h.act(turn, { action: 'handoff', to: 'reviewer', note: 'Look at this.' })
  w.h.finish(turn, 'Asking reviewer.')
  w.h.finish(w.h.start('reviewer'), 'Broke.', 'failed')
  expect(close(jobId)).toEqual([])
  expect(w.state(jobId)).toBe('waiting_on_you')
})

test('a question to the person keeps the job open until it is answered', () => {
  const jobId = begin()
  const turn = w.h.start('builder')
  const at = w.tick()
  w.db.sqlite
    .prepare(
      `INSERT INTO agent_questions (id, profile, run_id, prompt_id, generation, room_id, job_id, question, options,
                                    multi_select, status, delivery, created_at, expires_at, updated_at)
       VALUES ('q1', 'builder', ?, 'p1', 1, 'team', ?, 'Which year?', '[]', 0, 'pending', 'none', ?, ?, ?)`,
    )
    .run(turn.runId, jobId, at, at, at)
  w.h.finish(turn, 'I asked.')
  expect(close(jobId)).toEqual([])
  w.db.sqlite.exec("UPDATE agent_questions SET status = 'answered' WHERE id = 'q1'")
  expect(close(jobId)).not.toEqual([])
})

test('a card keeps the job open: its turn is running for as long as the card waits', () => {
  const jobId = begin()
  const turn = w.h.start('builder')
  w.db.sqlite
    .prepare("UPDATE runs SET status = 'waiting_for_approval' WHERE id = ?")
    .run(turn.runId)
  expect(close(jobId)).toEqual([])
  w.h.finish(turn, 'Done.')
  expect(close(jobId)).not.toEqual([])
})

test("only work's own jobs close here: not a trigger's, a person's or a chat's own thread", () => {
  const triggered = w.take(w.call('trigger', TRIGGER, 'w1', 'other'))
  w.h.finish(w.h.start('lead'), 'Done.')
  const ids = [
    triggered.started ? triggered.jobId : '',
    ...(
      w.db.sqlite.prepare('SELECT id FROM jobs WHERE is_default = 1').all() as { id: string }[]
    ).map((row) => row.id),
    'job_unknown',
  ]
  w.db.sqlite.exec(`UPDATE jobs SET source = '{"kind":"schedule"}' WHERE is_default = 1`)
  for (const id of ids) expect(close(id)).toEqual([])
  expect(w.state(ids[0]!)).toBe('waiting_on_you')
})

test("a trigger's setting to close and to report back says nothing about other work", () => {
  w.db.sqlite.exec('UPDATE triggers SET close_when_answered = 1')
  const jobId = begin()
  w.h.finish(w.h.start('builder'), 'Done.')
  // `closeIfAnswered` ran with the completed turn and found no trigger of that id.
  expect(w.state(jobId)).toBe('waiting_on_you')
  expect(reportBackOf(w.db.sqlite, jobId)).toBeNull()
  expect(() => startReportBack(w.db.sqlite, jobId, w.tick())).toThrow('didn’t come from a trigger')
  expect(close(jobId)).not.toEqual([])
  expect(close(jobId)).toEqual([])
})
