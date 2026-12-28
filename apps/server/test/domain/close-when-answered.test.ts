import { expect, test } from 'vitest'
import { createJob } from '../../src/domain/exchanges/job-store.ts'
import { endGoal } from '../../src/domain/goals/acts.ts'
import { retryReply } from '../../src/domain/message-runs-turns.ts'
import { closeIfAnswered } from '../../src/domain/triggers/close-when-answered.ts'
import {
  act,
  ask,
  db,
  finish,
  installExchangesHarness,
  job as defaultJob,
  start,
  tick,
} from './exchanges-helpers.ts'

// 3.39.0 (decision 187): a trigger set to close its job when the lead has answered closes the job once a completed turn
// leaves it waiting on the person with nothing open; everything else keeps the job open.

installExchangesHarness()

function trigger(closeWhenAnswered: boolean, reportBack: object = { mode: 'off' }) {
  const id = `trg_${'a'.repeat(24)}`
  const now = tick()
  db.sqlite
    .prepare(
      `INSERT INTO triggers (id, name, app, secret_sealed, mapping, template, report_back, created_at, updated_at,
                             close_when_answered)
       VALUES (?, 'Ask', 'Portal', 'sealed', '{"ref":"ref"}', 'Answer {{title}}', ?, ?, ?, ?)`,
    )
    .run(id, JSON.stringify(reportBack), now, now, closeWhenAnswered ? 1 : 0)
  return id
}

function triggerJob(triggerId: string) {
  const made = createJob(db.sqlite, 'team', 'Ask · a question', tick())
  db.sqlite.prepare('UPDATE jobs SET source = ? WHERE id = ?').run(
    JSON.stringify({
      app: 'Portal',
      ref: 'q1',
      title: 'a question',
      link: null,
      triggerId,
      missing: [],
    }),
    made.job.id,
  )
  return made.job.id
}

const stateOf = (jobId: string) =>
  db.sqlite.prepare('SELECT state, closed_at FROM jobs WHERE id = ?').get(jobId) as {
    state: string
    closed_at: string | null
  }

test('the lead answers: the job closes and the room is free', () => {
  const jobId = triggerJob(trigger(true))
  ask('lead', 'Answer a question.', { jobId })
  finish(start('lead'), 'Here is the answer.')
  expect(stateOf(jobId).state).toBe('closed')
  expect(stateOf(jobId).closed_at).not.toBeNull()
  const free = db.sqlite
    .prepare(
      "SELECT 1 FROM jobs WHERE room_id = 'team' AND is_default = 0 AND state IN ('open', 'working', 'waiting_on_you')",
    )
    .get()
  expect(free).toBeUndefined()
})

test('a goal at work in it keeps the job open; ending the goal closes it', () => {
  const jobId = triggerJob(trigger(true))
  const now = tick()
  db.sqlite
    .prepare(
      `INSERT INTO goals (id, room_id, job_id, message_id, state, started_at, created_at, updated_at)
       VALUES ('g', 'team', ?1, 'm', 'waiting', ?2, ?2, ?2)`,
    )
    .run(jobId, now)
  ask('lead', 'Answer a question.', { jobId })
  finish(start('lead'), 'Here is the answer.')
  expect(stateOf(jobId).closed_at).toBeNull()
  endGoal(db.sqlite, 'g', tick())
  expect(stateOf(jobId).state).toBe('closed')
})

test('with the setting off the job waits on the person, as before', () => {
  const jobId = triggerJob(trigger(false))
  ask('lead', 'Answer a question.', { jobId })
  finish(start('lead'), 'Here is the answer.')
  expect(stateOf(jobId)).toEqual({ state: 'waiting_on_you', closed_at: null })
})

test('a trigger that reports back keeps its job open for the report-back', () => {
  const jobId = triggerJob(
    trigger(true, { mode: 'fixed', tool: 'post_reply', args: '{"text":"{{job.summary}}"}' }),
  )
  ask('lead', 'Answer a question.', { jobId })
  finish(start('lead'), 'Here is the answer.')
  expect(stateOf(jobId).state).toBe('waiting_on_you')
})

test('a failed turn keeps the job open', () => {
  const jobId = triggerJob(trigger(true))
  ask('lead', 'Answer a question.', { jobId })
  finish(start('lead'), 'It broke.', 'failed')
  expect(stateOf(jobId).state).not.toBe('closed')
})

test('a hand-off still going keeps the job open; it closes once the work comes back answered', () => {
  const jobId = triggerJob(trigger(true))
  ask('lead', 'Answer a question.', { jobId })
  const lead = start('lead')
  act(lead, { action: 'handoff', to: 'builder', note: 'Look this up.' })
  finish(lead, 'Asking builder.')
  expect(stateOf(jobId).state).toBe('working')
  finish(start('builder'), 'Found it.')
  // The hand-off is done and nothing else is open: the work is answered, so the job closes.
  expect(stateOf(jobId).state).toBe('closed')
})

test('a question waiting for the person keeps the job open', () => {
  const jobId = triggerJob(trigger(true))
  ask('lead', 'Answer a question.', { jobId })
  const lead = start('lead')
  db.sqlite
    .prepare(
      `INSERT INTO agent_questions (id, profile, run_id, prompt_id, generation, room_id, job_id, question, options,
                                    multi_select, status, delivery, created_at, expires_at, updated_at)
       VALUES ('q1', 'lead', ?, 'p1', 1, 'team', ?, 'Which year?', '[]', 0, 'pending', 'none', ?, ?, ?)`,
    )
    .run(lead.runId, jobId, tick(), tick(), tick())
  finish(lead, 'Waiting for your answer.')
  expect(stateOf(jobId).state).toBe('waiting_on_you')
})

test("the room's own thread is never closed", () => {
  trigger(true)
  ask('lead', 'Hello.')
  finish(start('lead'), 'Hi.')
  const own = db.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(defaultJob()) as {
    state: string
  }
  expect(own.state).not.toBe('closed')
})

test('a stopped turn keeps the job open', () => {
  const jobId = triggerJob(trigger(true))
  ask('lead', 'Answer a question.', { jobId })
  finish(start('lead'), 'Partial.', 'stopped')
  expect(stateOf(jobId).state).not.toBe('closed')
})

test("the room's own thread never closes, even when a trigger names it", () => {
  const triggerId = trigger(true)
  db.sqlite
    .prepare('UPDATE jobs SET source = ? WHERE id = ?')
    .run(
      JSON.stringify({ app: 'Portal', ref: 'q', title: null, link: null, triggerId, missing: [] }),
      defaultJob(),
    )
  ask('lead', 'Hello.')
  finish(start('lead'), 'Hi.')
  const own = db.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(defaultJob()) as {
    state: string
  }
  expect(own.state).toBe('waiting_on_you')
})

test('an exchange that is not done keeps the job open on its own', () => {
  const jobId = triggerJob(trigger(true))
  db.sqlite.prepare("UPDATE jobs SET state = 'waiting_on_you' WHERE id = ?").run(jobId)
  const now = tick()
  db.sqlite
    .prepare(
      `INSERT INTO exchanges (id, job_id, kind, from_agent_id, to_agent_id, state, budget, opened_by_turn_id, created_at,
                              updated_at)
       VALUES ('x1', ?, 'handoff', 'lead', 'builder', 'paused_budget', 4, 't0', ?, ?)`,
    )
    .run(jobId, now, now)
  expect(closeIfAnswered(db.sqlite, jobId, 'none', tick())).toEqual([])
  expect(stateOf(jobId).state).toBe('waiting_on_you')
  db.sqlite.prepare("UPDATE exchanges SET state = 'done' WHERE id = 'x1'").run()
  expect(closeIfAnswered(db.sqlite, jobId, 'none', tick()).length).toBeGreaterThan(0)
  expect(stateOf(jobId).state).toBe('closed')
})

test('another run of the job still waiting, a summary included, keeps the job open', () => {
  const jobId = triggerJob(trigger(true))
  ask('lead', 'Answer a question.', { jobId })
  const lead = start('lead')
  ask('builder', 'Summarise.', { jobId })
  db.sqlite
    .prepare(
      "UPDATE message_runs SET purpose = 'summary' WHERE agent_id = 'builder' AND state = 'pending'",
    )
    .run()
  finish(lead, 'Here is the answer.')
  expect(stateOf(jobId).state).toBe('waiting_on_you')
})

test('a trigger deleted after its call still closes the job it started', () => {
  const triggerId = trigger(true)
  const jobId = triggerJob(triggerId)
  db.sqlite.prepare('UPDATE triggers SET deleted_at = ? WHERE id = ?').run(tick(), triggerId)
  ask('lead', 'Answer a question.', { jobId })
  finish(start('lead'), 'Here is the answer.')
  expect(stateOf(jobId).state).toBe('closed')
})

test('a reply in a job that closed itself cannot be retried', () => {
  const jobId = triggerJob(trigger(true))
  ask('lead', 'Answer a question.', { jobId })
  const lead = start('lead')
  finish(lead, 'Here is the answer.')
  expect(stateOf(jobId).state).toBe('closed')
  expect(() =>
    retryReply(db.sqlite, 'team', `reply:${lead.turnId}`, 'n1', tick(), { another: true }),
  ).toThrow('This job is closed. Reopen it to try again.')
})
