import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { needsElsewhere } from '../../src/domain/needs-elsewhere.ts'
import { waitingRows } from '../../src/domain/what-waits.ts'
import { Troubles } from '../../src/db/row-by-row.ts'
import { applyJournalEvidence } from '../../src/domain/orchestration/fence.ts'
import {
  agent,
  decide,
  definition,
  edge,
  end,
  finishedRun,
  gate,
  run,
  start,
  wfHarness,
  type Harness,
} from './wf-harness.ts'

// One run whose definition can't be read held up the pass for all runs: each run settles by itself now.

let h: Harness
beforeEach(async () => {
  h = await wfHarness()
})
afterEach(() => h.close())

const asks = () =>
  definition([gate('ok'), agent('build'), end()], [edge('ok', 'build'), edge('build', 'done')])
const damage = (id: string) =>
  h.db.sqlite.prepare("UPDATE wf_runs SET definition = '{}' WHERE orchestration_id = ?").run(id)
const definitionOf = (id: string) =>
  h.rows<{ definition: string }>(
    'SELECT definition FROM wf_runs WHERE orchestration_id = ?',
    id,
  )[0]!.definition
const gates = (id: string) =>
  h
    .rows<{ status: string }>('SELECT status FROM wf_gates WHERE orchestration_id = ?', id)
    .map((row) => row.status)
const shown = (id: string) => h.orch.workflowSummary(id)
const control = (id: string) => ({ orchestrationRevision: shown(id).revision })
const summaries = () => h.orch.workflowRuns().items

/** Two runs that wait at a gate, the first of them damaged, and a pass over both. */
async function twoRuns() {
  const bad = await start(h, asks())
  const good = await start(h, asks())
  await h.until(() => gates(bad).length + gates(good).length === 2)
  const whole = definitionOf(bad)
  damage(bad)
  await h.settle()
  return { bad, good, whole }
}

test('a run that can’t be read stops no other, and is paused, named and logged once', async () => {
  const { bad, good } = await twoRuns()
  await decide(h, good, 'ok', 'approve')
  await h.until(() => finishedRun(h, good, 'succeeded'))
  const later = await start(h, definition([agent('build'), end()], [edge('build', 'done')]))
  await h.until(() => finishedRun(h, later, 'succeeded'))

  expect(shown(bad)).toMatchObject({
    ...{ status: 'paused', pauseReason: 'unreadable', title: expect.stringContaining('Test') },
    needsYou: [{ kind: 'paused', reason: 'unreadable' }],
  })
  expect([gates(bad), definitionOf(bad)]).toEqual([['open'], '{}'])
  expect(summaries().map(({ id, pauseReason }) => [id, pauseReason])).toEqual(
    expect.arrayContaining([
      [bad, 'unreadable'],
      [good, null],
    ]),
  )
  expect(h.errors.map(String)).toEqual([expect.stringContaining(`Run ${bad} can’t be read`)])
})

test('the bell counts it once, not once more for its gate', async () => {
  const { bad, good } = await twoRuns()
  const waits = needsElsewhere(h.db.sqlite, () => null).filter((item) => item.from === 'run')
  expect(waits.filter((item) => item.of === bad)).toHaveLength(1)
  expect(waits.filter((item) => item.of === good)).toHaveLength(1)
})

test('Try again: still damaged it is paused again, whole again it goes on at its gate', async () => {
  const { bad, whole } = await twoRuns()
  await h.orch.wfResume(bad, control(bad))
  await h.settle()
  expect(shown(bad).pauseReason).toBe('unreadable')
  // A new try is a new answer: that one is told too.
  const told = h.errors.length

  h.db.sqlite
    .prepare('UPDATE wf_runs SET definition = ? WHERE orchestration_id = ?')
    .run(whole, bad)
  await h.orch.wfResume(bad, control(bad))
  await h.settle()
  expect(shown(bad)).toMatchObject({ status: 'running', pauseReason: null })
  await decide(h, bad, 'ok', 'approve')
  await h.until(() => finishedRun(h, bad, 'succeeded'))
  expect(h.errors).toHaveLength(told)
})

test('Try again brings back the pause it had before, and Score’s start tries once more by itself', async () => {
  const { bad, good, whole } = await twoRuns()
  const repair = () =>
    h.db.sqlite
      .prepare('UPDATE wf_runs SET definition = ? WHERE orchestration_id = ?')
      .run(whole, bad)
  repair()
  await h.orch.wfResume(bad, control(bad))
  // A pause that only the person ends.
  h.db.sqlite
    .prepare(
      "UPDATE orchestrations SET status = 'paused', pause_reason = 'abandonment' WHERE id = ?",
    )
    .run(bad)
  for (const again of [() => h.orch.wfResume(bad, control(bad)), () => h.orch.recover()]) {
    damage(bad)
    await h.settle()
    expect(shown(bad).pauseReason).toBe('unreadable')
    await again()
    // Not readable yet: it stays where it is, and what it had is not forgotten.
    expect(shown(bad).pauseReason).toBe('unreadable')
    repair()
    await again()
    expect(shown(bad)).toMatchObject({ status: 'paused', pauseReason: 'abandonment' })
  }
  expect(shown(good).status).toBe('running')
})

const minutes = async (n: number) => {
  for (let i = 0; i < n; i++) {
    await h.scheduler.advance(60_000)
    h.orch.kick()
    await h.orch.idle()
  }
}

test('an error of Score’s own pauses nobody: that run is tried at every pass, and waits once after ten minutes', async () => {
  const id = await start(h, asks())
  const good = await start(h, asks())
  await h.until(() => gates(id).length + gates(good).length === 2)
  const orch = h.orch as never as { settle(ctx: unknown, id: string): boolean }
  const settle = orch.settle.bind(orch)
  const wrong = vi.spyOn(orch, 'settle').mockImplementation((ctx, one) => {
    if (one === id) throw new TypeError('x is not a function')
    return settle(ctx, one)
  })
  /** In the bell and on the phone, and in what rings. */
  const stuck = () => [
    needsElsewhere(h.db.sqlite, () => null).flatMap((item) => item.id.startsWith('stuck:') ? [item.id] : []),
    waitingRows(h.db.sqlite, began).flatMap(({ what, origin }) => (what === 'stuck' ? [origin] : [])),
  ] // prettier-ignore
  await minutes(5)
  const began = new Date(h.scheduler.now()).toISOString()
  await decide(h, good, 'ok', 'approve')
  await h.until(() => finishedRun(h, good, 'succeeded'))
  expect(shown(id)).toMatchObject({ status: 'running', pauseReason: null })
  expect(shown(id).stuckSince).toBeUndefined()
  expect(stuck()).toEqual([[], []])
  await minutes(8)
  const since = shown(id).stuckSince
  expect(shown(id)).toMatchObject({ status: 'running', stuckSince: expect.any(String) })
  expect(shown(id).needsYou).toContainEqual({ kind: 'stuck', since })
  const once = `stuck:${id}:${since}`
  expect(stuck()).toEqual([[once], [once]])
  // The same one, however long it lasts and also after a restart.
  await minutes(5)
  await h.orch.recover()
  await minutes(1)
  expect(stuck()).toEqual([[once], [once]])
  expect(h.errors.map(String)).toEqual([expect.stringContaining(`Run ${id} went wrong`)])

  wrong.mockRestore()
  await minutes(3)
  expect(shown(id).stuckSince).toBeUndefined()
  expect(stuck()).toEqual([[], []])
  await decide(h, id, 'ok', 'approve')
  await h.until(() => finishedRun(h, id, 'succeeded'))
})

test('Stop ends it, and any other decision says why it can’t be taken', async () => {
  const { bad } = await twoRuns()
  const [asked] = h.rows<{ id: string; revision: number }>(
    'SELECT id, revision FROM wf_gates WHERE orchestration_id = ?',
    bad,
  )
  const answer = {
    decision: 'approve' as const,
    expectedRevision: asked!.revision,
    ...control(bad),
  }
  await expect(h.orch.wfGateDecision(bad, asked!.id, answer)).rejects.toMatchObject({
    ...{ status: 409, code: 'run_unreadable' },
  })
  expect(gates(bad)).toEqual(['open'])
  await h.orch.wfStop(bad)
  await h.until(() => shown(bad).status === 'stopped')
  expect(gates(bad)).toEqual(['withdrawn'])
  expect(shown(bad).needsYou).toEqual([])
})

test('a run that was working is stopped too', async () => {
  const id = await start(
    h,
    definition([agent('build', { instruction: '[fake:hold]' }), end()], [edge('build', 'done')]),
  )
  await h.until(() => h.rows('SELECT 1 FROM orc_attempts WHERE state = ?', 'running').length === 1)
  damage(id)
  await h.settle()
  expect(shown(id).status).toBe('paused')
  await h.orch.wfStop(id)
  await h.until(() => shown(id).status === 'stopped')
  expect(h.rows('SELECT 1 FROM runs WHERE status = ?', 'running')).toEqual([])
})

test('after a restart the others go on, and what the damaged one was sending is never sent again', async () => {
  const { good } = await twoRuns()
  const held = [agent('build', { instruction: '[fake:hold]' }), end()]
  const bad = await start(h, definition(held, [edge('build', 'done')]))
  const attempts = () =>
    h.rows('SELECT state, run_id FROM orc_attempts WHERE orchestration_id = ?', bad)
  await h.until(() => attempts()[0]?.['state'] === 'running')
  const [before] = attempts()
  damage(bad)
  // Score stopped before it had stored what the send answered.
  h.db.sqlite
    .prepare(
      "UPDATE orc_attempts SET state = 'send_started', run_id = NULL WHERE orchestration_id = ?",
    )
    .run(bad)
  await h.orch.close()

  await h.orch.recover()
  expect(shown(bad).pauseReason).toBe('unreadable')
  expect(attempts()).toEqual([before])
  expect(run(h, good)).toMatchObject({ status: 'running', needsYou: [{ kind: 'gate' }] })
})

test('what the journal says of a run that can’t be read is left out, and told once', async () => {
  const { bad } = await twoRuns()
  h.db.sqlite.prepare("UPDATE orchestrations SET allowed_agents = '[7]' WHERE id = ?").run(bad)
  const renewal = { kind: 'renewal', orchestrationId: bad, nodeId: 'build', renewals: 1, n: 1 }
  const ids = { predecessorId: 'a1', successorId: 'a2' }
  const said: string[] = []
  const troubles = new Troubles((error) => said.push(error.message))
  for (let n = 0; n < 2; n++)
    expect(
      applyJournalEvidence(h.db.sqlite, [{ ...renewal, ...ids }] as never, '2026-01-01', troubles),
    ).toBe(0)
  expect(said).toEqual([expect.stringContaining(`run ${bad}, step build can’t be read`)])
})

test('an error of the machine still stops the pass and pauses nobody', async () => {
  const { good, bad } = await twoRuns()
  const before = h.errors.length
  const busy = Object.assign(new Error('database is locked'), {
    ...{ code: 'ERR_SQLITE_ERROR', errcode: 5 },
  })
  const settle = vi.spyOn(h.orch as never as { settle(): boolean }, 'settle')
  settle.mockImplementation(() => {
    throw busy
  })
  await expect(decide(h, good, 'ok', 'approve')).rejects.toBe(busy)
  h.orch.kick()
  await h.orch.idle().catch(() => undefined)
  expect(h.errors.slice(before)).toContain(busy)
  settle.mockRestore()
  expect(run(h, good)).toMatchObject({ status: 'running', needsYou: [{ kind: 'gate' }] })
  expect(shown(bad).pauseReason).toBe('unreadable')
})

test('a busy database while a step is about to start stops the pass and blocks nothing for later', async () => {
  const busy = Object.assign(new Error('database is locked'), {
    ...{ code: 'ERR_SQLITE_ERROR', errcode: 5 },
  })
  const asked = vi.spyOn(h.orch as never as { waitsForPlace(): boolean }, 'waitsForPlace')
  asked.mockImplementationOnce(() => {
    throw busy
  })
  const id = await start(h, definition([agent('build'), end()], [edge('build', 'done')]))
  await h.until(() => finishedRun(h, id, 'succeeded'))
  expect(h.errors).toEqual([busy])
})

test.each([new RangeError('Invalid time value'), new TypeError('bug'), new Error('no such part')])(
  'whatever goes wrong with one run while its step is about to start blocks no other: %s',
  async (wrong) => {
    const work = () => start(h, definition([agent('build'), end()], [edge('build', 'done')]))
    const orch = h.orch as never as { beginSend(ctx: unknown, id: string): unknown }
    const send = orch.beginSend.bind(orch)
    let bad = ''
    vi.spyOn(orch, 'beginSend').mockImplementation((ctx, id) => {
      const [of] = h.rows<{ run: string }>('SELECT orchestration_id AS run FROM orc_attempts WHERE id = ?', id) // prettier-ignore
      bad ||= of!.run
      if (of!.run === bad) throw wrong
      return send(ctx, id)
    })
    await work()
    await h.settle()
    expect(bad).not.toBe('')
    const good = await work()
    await h.until(() => finishedRun(h, good, 'succeeded'))
    expect(h.fence.view().fenced).toBe(false)
    await minutes(13)
    expect(h.fence.view().fenced).toBe(false)
    expect(shown(bad).needsYou).toContainEqual(expect.objectContaining({ kind: 'stuck' }))
  },
)

test('an error of the machine while a send is recorded still blocks every start', async () => {
  const full = Object.assign(new Error('database or disk is full'), {
    ...{ code: 'ERR_SQLITE_ERROR', errcode: 13 },
  })
  vi.spyOn(h.orch as never as { beginSend(): unknown }, 'beginSend').mockImplementationOnce(() => {
    throw full
  })
  await start(h, definition([agent('build'), end()], [edge('build', 'done')]))
  await h.until(() => h.fence.view().fenced)
  expect(h.fence.view().reason).toBe('journal_unwritable')
})

const HUGE = ['orchestrations.revision', 'orchestrations.stored_bytes', 'orchestrations.reserve_bytes', 'orchestrations.lead_turns_used', 'orc_attempts.commands', 'orc_attempts.dispatch_generation', 'wf_runs.version', 'wf_nodes.revision'] // prettier-ignore
test.each(HUGE)(
  'a number too large for JavaScript in %s of one run stops no other, and Stop ends it',
  async (where) => {
    const held = [agent('build', { instruction: '[fake:hold]' }), end()]
    const bad = await start(h, definition(held, [edge('build', 'done')]))
    const good = await start(h, asks())
    await h.until(() => gates(good).length === 1)
    await h.until(() => h.rows('SELECT 1 FROM orc_attempts WHERE state = ?', 'running').length > 0)
    const [table, column] = where.split('.') as [string, string]
    h.db.sqlite
      .prepare(
        `UPDATE ${table} SET ${column} = 1152921504606846976 WHERE ${table === 'orchestrations' ? 'id' : 'orchestration_id'} = ?`,
      )
      .run(bad)
    const listed = () => summaries().map(({ id }) => id).sort() // prettier-ignore
    expect(listed()).toEqual([bad, good].sort())
    await h.settle()
    await decide(h, good, 'ok', 'approve')
    await h.until(() => finishedRun(h, good, 'succeeded'))
    const later = await start(h, definition([agent('build'), end()], [edge('build', 'done')]))
    await h.until(() => finishedRun(h, later, 'succeeded'))
    // Score starts with it, too.
    expect(h.fence.startupCheck()).toEqual({ fenced: false, reasons: [] })
    await h.orch.wfStop(bad)
    await h.until(() => shown(bad).endedAt !== null)
    expect(listed()).toEqual([bad, good, later].sort())
  },
)

test('one unbroken error waits once, however long the computer sleeps between two passes', async () => {
  const id = await start(h, asks())
  await h.until(() => gates(id).length === 1)
  const orch = h.orch as never as { settle(): boolean }
  vi.spyOn(orch, 'settle').mockImplementation(() => {
    throw new TypeError('bug')
  })
  const words = () =>
    h.rows<{ kind: string }>(
      "SELECT kind FROM orc_history WHERE orchestration_id = ? AND kind IN ('stuck', 'unstuck')",
      id,
    )
  await minutes(12)
  expect(words()).toEqual([{ kind: 'stuck' }])
  const gap = fc.oneof(fc.integer({ min: 1, max: 12 }), fc.integer({ min: 13, max: 900 }))
  await fc.assert(
    fc.asyncProperty(fc.array(gap, { maxLength: 8 }), async (gaps) => {
      for (const gap of gaps) {
        await h.scheduler.advance(gap * 60_000)
        await minutes(1)
      }
      expect(words()).toEqual([{ kind: 'stuck' }])
    }),
    { numRuns: 20 },
  )
})
