import { afterEach, expect, test } from 'vitest'
import { byTurn } from '../helpers/scripted-lead.ts'
import { endRun, harness, stopWithoutProof, type Harness } from './harness.ts'

// A run that a lead plans is left alone in the same way as a workflow's (`workflows/one-bad-run.test.ts`).

let h: Harness
afterEach(() => h.close())

test('a lead’s run that can’t be read stops no other, and can be stopped', async () => {
  h = await harness()
  const bad = await h.create()
  h.db.sqlite.prepare("UPDATE orchestrations SET plan = '{}' WHERE id = ?").run(bad)
  const good = await h.create()
  await h.until(() => h.orch.summary(good).status === 'succeeded')

  const shown = h.orch.summary(bad)
  expect(shown).toMatchObject({
    ...{ status: 'paused', pauseReason: 'unreadable' },
    needsYou: [{ kind: 'paused', reason: 'unreadable' }],
  })
  expect(
    h.orch
      .list()
      .items.map((run) => run.id)
      .sort(),
  ).toEqual([bad, good].sort())
  // Its page and its history have one answer, with what is left to say of it.
  for (const whole of [() => h.orch.snapshot(bad), () => h.orch.events(bad)])
    expect(whole).toThrow(
      expect.objectContaining({ status: 409, code: 'run_unreadable', details: { run: shown } }),
    )
  expect(h.errors).toHaveLength(1)

  await h.orch.stop(bad)
  await h.until(() => h.orch.summary(bad).status === 'stopped')
  expect(h.orch.summary(bad).ownership).toBe('released')
})

test('what a stopped lead’s run was sending when Score crashed waits for the person, who can end it', async () => {
  h = await harness()
  const bad = await h.create()
  const sent = () => h.rows('SELECT 1 FROM orc_attempts WHERE run_id IS NOT NULL').length > 0
  await h.until(sent)
  h.db.sqlite.prepare("UPDATE orchestrations SET plan = '{}' WHERE id = ?").run(bad)
  h.db.sqlite
    .prepare("UPDATE orc_attempts SET state = 'unknown', run_id = NULL WHERE orchestration_id = ?")
    .run(bad)
  await h.settle()
  await h.orch.stop(bad)
  await h.settle()
  const { status, needsYou, revision } = h.orch.summary(bad)
  expect(status).toBe('stopping')
  expect(new Set(needsYou.map((item) => item.kind))).toEqual(new Set(['unknown']))
  const attemptIds = needsYou.flatMap((item) => (item.kind === 'unknown' ? [item.attemptId] : []))
  await h.orch.abandon(bad, { attemptIds, acknowledge: true, orchestrationRevision: revision })
  expect(h.orch.summary(bad)).toMatchObject({ status: 'stopped', needsYou: [] })
})

/** A lead's run whose one step is at work. */
async function working(): Promise<{ id: string; run: string }> {
  const assign = byTurn({
    1: async (turn) => {
      await turn.call('orch.assign', { agent: 'builder', instruction: '[fake:hold] work' })
    },
  })
  h = await harness({ lead: { script: assign } })
  const check = { command: 'true', workspace: '/tmp/repo', timeoutSec: 60, when: 'each_step' }
  const id = await h.create({ check } as never)
  const step = () =>
    h.rows<{ run: string }>(
      `SELECT a.run_id AS run FROM orc_attempts a JOIN runs r ON r.id = a.run_id
       WHERE a.kind = 'step' AND a.state = 'running' AND r.status = 'running'`,
    )
  await h.until(() => step().length === 1)
  return { id, run: step()[0]!.run }
}

test.each(['before', 'while'])(
  'Stop ends a run whose step ended %s it stopped, when that end can’t be stored',
  async (when) => {
    const { id, run } = await working()
    h.db.sqlite.prepare("UPDATE orchestrations SET check_json = '{}' WHERE id = ?").run(id)
    if (when === 'before') {
      await endRun(h, run, 'completed')
      await h.settle()
      await h.orch.stop(id)
    } else {
      const stop = h.engine.stopRun.bind(h.engine)
      h.engine.stopRun = async (asked) => {
        if (asked.runId === run) await endRun(h, run, 'completed')
        return stop(asked)
      }
      await h.orch.stop(id)
    }
    await h.until(() => h.orch.summary(id).status === 'stopped', 6_000)
  },
)

test('a step stopped by itself before, and never confirmed as ended, is asked about when the whole run stops', async () => {
  const { id } = await working()
  stopWithoutProof(h)
  const control = () => ({ orchestrationRevision: h.orch.summary(id).revision })
  await h.orch.stopStep(id, 's1', control())
  await h.settle()
  await h.orch.stop(id)
  await h.settle()
  const { status, needsYou } = h.orch.summary(id)
  expect(status).toBe('stopping')
  const attemptIds = needsYou.flatMap((item) => (item.kind === 'unknown' ? [item.attemptId] : []))
  const [step] = h.rows<{ id: string }>(
    "SELECT id FROM orc_attempts WHERE orchestration_id = ? AND kind = 'step'",
    id,
  )
  expect(attemptIds).toContain(step!.id)
  await h.orch.abandon(id, { attemptIds, acknowledge: true, ...control() })
  expect(h.orch.summary(id).status).toBe('stopped')
})

test('a column that holds JSON of another shape can’t be read either, and its page says so', async () => {
  const { id } = await working()
  h.db.sqlite.prepare("UPDATE orchestrations SET acknowledgement = 'null' WHERE id = ?").run(id)
  await h.settle()
  expect(h.orch.summary(id)).toMatchObject({ status: 'paused', pauseReason: 'unreadable' })
  expect(() => h.orch.snapshot(id)).toThrow(
    expect.objectContaining({ status: 409, code: 'run_unreadable' }),
  )
})

test('a line that the journal refuses for what is stored of one run blocks no other', async () => {
  const { id } = await working()
  h.db.sqlite
    .prepare("UPDATE orc_attempts SET agent_incarnation = '' WHERE orchestration_id = ?")
    .run(id)
  await h.orch.stop(id)
  await h.orch.close()
  await h.orch.recover()
  await h.settle()
  expect(h.fence.view().fenced).toBe(false)
  expect(h.errors.map(String)).toContainEqual(expect.stringContaining('in the journal'))
})
