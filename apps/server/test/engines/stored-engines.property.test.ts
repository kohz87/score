import {
  CodingRuntimeSchema,
  isPersonalRuntime,
  PAST_PROGRAMS,
  pastProgramRefusal,
  PastProgramSchema,
} from '@score/contract'
import fc from 'fast-check'
import { beforeEach, expect, test, vi } from 'vitest'
import { engineOfRuntime } from '../../src/engines/engine-of.ts'
import { enginePort } from '../../src/engines/registry.ts'
import { readAgent, reconcileAgents } from '../../src/domain/agents.ts'
import { returnToHermes } from '../../src/domain/hermes-copy/back.ts'
import { copiedWork } from '../../src/domain/hermes-copy/copied-work.ts'
import { leaveInHermes } from '../../src/domain/hermes-copy/leave.ts'
import '../db-helpers.ts'
import '../helpers/fast-check-seed.ts'
import {
  coding,
  db,
  dir,
  ingest,
  makeRoom,
  rebootWith,
  replies,
  request,
  roomId,
  runRow,
  say,
  setupCodingRuntime,
  style,
  workspace,
} from '../runtimes/coding-runtime-helpers.ts'
import {
  openReplies,
  openRuns,
  recorder,
  serverLocator,
  type Recorder,
} from '../runtimes/engines-off-helpers.ts'
import { createRepeating } from '../../src/domain/repeating/store.ts'
import { capabilitiesOf } from '../../src/engines/engine-of.ts'
import { changeNow } from './engine-change-helpers.ts'
import {
  recordingPort,
  storeAgent,
  storedRuntimes,
  storeProfile,
  storeRun,
} from './engines-helpers.ts'
import { hermesTeam } from './hermes-beside.ts'

// RT.R1b: whatever engine an older database holds, Score opens, lists, explains, settles and removes it, and never runs one
// it no longer offers. The values come from the migrations' own CHECKs, so a new one is covered the day it is allowed.

setupCodingRuntime(undefined, hermesTeam)

const STORED = storedRuntimes()
const LABEL: Record<string, string> = {
  'claude-code': 'Claude Code',
  ...PAST_PROGRAMS,
  opencode: 'OpenCode',
}
const sentenceOf = (runtime: string) =>
  pastProgramRefusal(runtime) ?? `${LABEL[runtime]} is turned off in this version of Score.`
const NOT_RUN = STORED.filter((runtime) => engineOfRuntime(runtime) === null)

let record: Recorder
beforeEach(async () => {
  record = recorder(dir)
  await rebootWith({ locator: serverLocator(record) })
})

const publish = async () => reconcileAgents(ingest, await coding.details())
const ok = async (url: string) => {
  const response = await request('GET', url)
  expect(response.statusCode, `${url}: ${response.body}`).toBe(200)
  return response.json()
}
interface Shown {
  id: string
  engine: string | null
  runtime?: string
}

test('the migrations allow exactly the runtimes the code knows', () => {
  expect(STORED).toEqual([...CodingRuntimeSchema.options].sort())
  expect(NOT_RUN).toEqual([...PastProgramSchema.options, 'opencode'].sort())
})

test.each(STORED)(
  'a stored %s agent: lists, rooms, spend, reports, recovery, removal',
  async (runtime) => {
    storeAgent(db, 'coder', runtime)
    storeRun(db, 'left-open', 'coder', runtime)
    storeRun(db, 'paid', 'coder', runtime)
    db.sqlite
      .prepare(
        `UPDATE runs SET status = 'completed', cost_usd = 0.5, cost_kind = 'estimated', started_at = ?, ended_at = ? WHERE id = 'paid'`,
      )
      .run(new Date().toISOString(), new Date().toISOString())
    // The restarted server ends the run its predecessor left open.
    await rebootWith({ locator: serverLocator(record) })
    await coding.recover()
    expect(runRow('left-open').status).not.toBe('running')
    await publish()
    await makeRoom()

    const engine = engineOfRuntime(runtime)
    const listed = ((await ok('/api/coding-agents')).items as Shown[]).map((agent) => agent.id)
    expect(listed).toEqual(['coder'])
    // A projection stored by 3.x has no engine: it is read from the agent's row each time.
    db.sqlite.exec("UPDATE agents_proj SET detail = json_remove(detail, '$.engine')")
    const team = (await ok('/api/agents')).items as Shown[]
    expect(team.filter((agent) => agent.id === 'coder')).toMatchObject([{ engine, runtime }])
    expect(await ok('/api/agents/coder')).toMatchObject({ engine, runtime })
    expect(readAgent(db.sqlite, 'lead')!.engine).toBe('hermes')
    expect(readAgent(db.sqlite, 'coder')!.engine).toBe(engine)
    await ok('/api/rooms')
    await ok(`/api/rooms/${roomId}`)
    const report = await ok('/api/reports?range=7d')
    expect(
      report.byAgent.find((row: { agentId: string }) => row.agentId === 'coder'),
    ).toMatchObject({ spendUsd: null, runtime })
    // On the person's plan: counted among the coding agents, never as money spent.
    expect(report.codingAgents.rows).toMatchObject([{ agentId: 'coder', runtime, usd: null }])

    // Its id stays taken, for both kinds of agent, while it is there and after it was removed.
    const taken = async () => {
      const another = await request('POST', '/api/coding-agents', {
        id: 'coder',
        name: 'Again',
        runtime: 'codex',
        workspace,
        style,
      })
      const create = { id: 'coder', name: 'Again', role: 'Builds', model: 'm', style }
      const preview = await request('POST', '/api/agents/preview', { kind: 'create', ...create })
      for (const response of [another, preview]) {
        expect(response.statusCode, response.body).toBe(409)
        expect(response.json().error).toMatchObject({
          code: 'conflict',
          message: 'An agent with this ID already exists.',
        })
      }
    }
    await taken()
    const removed = await request('DELETE', '/api/coding-agents/coder')
    expect(removed.statusCode, removed.body).toBe(204)
    expect((await ok('/api/coding-agents')).items).toEqual([])
    await taken()
    if (engine === null) expect(record.runtimes()).not.toContain(runtime)
  },
)

test.each(NOT_RUN)(
  'a chat turn waiting for a stored %s agent fails once, with a sentence',
  async (runtime) => {
    storeAgent(db, 'coder', runtime)
    await publish()
    await makeRoom()
    await say('@coder please do it')
    const settled = () =>
      vi.waitFor(
        () => {
          expect(replies()).toHaveLength(1)
          expect(openReplies()).toEqual([])
        },
        { timeout: 15_000, interval: 25 },
      )
    await settled()
    const attempts = () =>
      db.sqlite.prepare("SELECT turn_id, state FROM message_runs WHERE agent_id = 'coder'").all()
    const before = attempts()
    expect(before).toMatchObject([{ state: 'failed' }])
    expect(JSON.stringify(replies()[0]!.parts)).toContain(sentenceOf(runtime))
    // A restart sends it nowhere again.
    await rebootWith({ locator: serverLocator(record) })
    await coding.recover()
    await ingest.drain()
    await settled()
    expect(attempts()).toEqual(before)
    expect(openRuns()).toEqual([])
    expect(record.runtimes()).not.toContain(runtime)
  },
)

test('a waiting turn whose room continued an outside session also fails once instead of being asked forever', async () => {
  storeAgent(db, 'coder', 'opencode')
  await publish()
  await makeRoom()
  db.sqlite
    .prepare(
      `INSERT INTO room_sessions (room_id, agent_id, session_id, mode)
       VALUES (?, 'coder', 'outside-1', 'same_session')`,
    )
    .run(roomId)
  await say('@coder please go on')
  await vi.waitFor(() => expect(openReplies()).toEqual([]), { timeout: 5_000, interval: 25 })
  expect(replies()).toHaveLength(1)
  expect(JSON.stringify(replies()[0]!.parts)).toContain('OpenCode is turned off')
})

test('recovery of the coding runtime leaves runs of other engines alone', async () => {
  storeRun(db, 'of-hermes', 'lead', 'hermes')
  storeRun(db, 'of-score', 'lead', 'score')
  for (const runtime of STORED) storeRun(db, `of-${runtime}`, 'gone', runtime)
  await rebootWith({ locator: serverLocator(record) })
  await coding.recover()
  expect(runRow('of-hermes').status).toBe('running')
  expect(runRow('of-score').status).toBe('running')
  for (const runtime of STORED) expect(runRow(`of-${runtime}`).status).not.toBe('running')
})

test('any mix of stored agents lists whole, each with the engine of its row', async () => {
  const stored = fc.record({ runtime: fc.constantFrom(...STORED), removed: fc.boolean() })
  await fc.assert(
    fc.asyncProperty(fc.array(stored, { maxLength: 6 }), async (rows) => {
      db.sqlite.exec('DELETE FROM coding_agents')
      rows.forEach((row, at) => storeAgent(db, `stored-${at}`, row.runtime, row.removed))
      const expected = rows.flatMap((row, at) => (row.removed ? [] : [`stored-${at}`]))
      const listed = (await ok('/api/coding-agents')).items as Shown[]
      expect(listed.map((agent) => agent.id).sort()).toEqual(expected)
      for (const detail of await coding.details())
        expect(rows[Number(detail.id.slice(7))]!.runtime).toBe(detail.runtime)
    }),
    { numRuns: 25 },
  )
})

test('any mix of stored agents: only a live Codex one can change its engine, and the lists follow it there and back', async () => {
  storeProfile(db, 'provider-only', 'score', true)
  const stored = fc.record({ runtime: fc.constantFrom(...STORED), removed: fc.boolean() })
  await fc.assert(
    fc.asyncProperty(fc.array(stored, { maxLength: 6 }), async (rows) => {
      db.sqlite.exec(
        "DELETE FROM score_repeating; DELETE FROM coding_agents; DELETE FROM agent_profile_texts; DELETE FROM agent_profiles WHERE id != 'provider-only'",
      )
      rows.forEach((row, at) => storeAgent(db, `stored-${at}`, row.runtime, row.removed))
      const live = rows.flatMap((row, at) => (row.removed ? [] : [`stored-${at}`]))
      const changeable = live.filter((id) => rows[Number(id.slice(7))]!.runtime === 'codex')
      rows.forEach((row, at) => {
        const id = `stored-${at}`
        if (changeable.includes(id)) changeNow(db, id, 'score')
        else
          expect(() => changeNow(db, id, 'score')).toThrow(
            row.runtime === 'codex'
              ? 'Couldn’t find that agent.'
              : isPersonalRuntime(row.runtime)
                ? `An agent on ${LABEL[row.runtime]} keeps its engine.`
                : sentenceOf(row.runtime),
          )
      })
      const listed = async () =>
        ((await ok('/api/coding-agents')).items as Shown[]).map((agent) => agent.id).sort()
      expect(await listed()).toEqual(live.filter((id) => !changeable.includes(id)))
      // Every engine there is takes tasks (RT.U5-6); repeating jobs only an agent that Score itself runs, and the others are
      // told so.
      rows.forEach((row, at) => {
        const id = `stored-${at}`
        const can = changeable.includes(id)
        const has = capabilitiesOf(db.sqlite, id)
        expect(has?.tasks ?? false, row.runtime).toBe(can || engineOfRuntime(row.runtime) !== null)
        expect(has?.schedules ?? false, row.runtime).toBe(can)
        const job = { title: 'Job', prompt: 'x', schedule: 'every 1h', timezone: 'UTC' }
        const make = () => createRepeating(db.sqlite, id, job, new Date().toISOString())
        if (can) expect(make()).toMatchObject({ agentId: id, enabled: true })
        else expect(make).toThrow(/This agent (?:was removed|can’t have repeating jobs)\./)
      })
      for (const id of changeable) {
        // Never left behind with an engine that can't do it: the change waits until the person has ended it.
        expect(() => changeNow(db, id, 'codex')).toThrow('work that the new engine can’t do')
        db.sqlite.prepare('DELETE FROM score_repeating WHERE agent_id = ?').run(id)
        changeNow(db, id, 'codex')
      }
      expect(await listed()).toEqual(live)
    }),
    { numRuns: 25 },
  )
})

test('any mix of stored agents: whoever has none of its rows of a move can’t go to Hermes, and nobody of them is left there', async () => {
  const stored = fc.record({ runtime: fc.constantFrom(...STORED), removed: fc.boolean() })
  await fc.assert(
    fc.asyncProperty(fc.array(stored, { minLength: 1, maxLength: 6 }), async (rows) => {
      db.sqlite.exec('DELETE FROM coding_agents')
      rows.forEach((row, at) => storeAgent(db, `stored-${at}`, row.runtime, row.removed))
      await publish()
      const before = await ok('/api/coding-agents')
      const now = new Date().toISOString()
      for (const at of rows.keys()) {
        const id = `stored-${at}`
        expect(() => db.tx((sqlite) => returnToHermes(sqlite, copiedWork, id, now))).toThrow()
        expect(() => db.tx((sqlite) => leaveInHermes(sqlite, id, now))).toThrow()
      }
      expect(await ok('/api/coding-agents')).toEqual(before)
      expect(db.sqlite.prepare('SELECT 1 FROM hermes_left').all()).toEqual([])
    }),
    { numRuns: 25 },
  )
})

test('a coding agent cannot take the id of a Hermes agent that is still being set up', async () => {
  db.sqlite
    .prepare(
      "INSERT INTO agent_lifecycle (agent_id, incarnation_id, state, operation_id) VALUES ('fresh', '00000000-0000-4000-8000-000000000001', 'setting_up', '00000000-0000-4000-8000-000000000002')",
    )
    .run()
  const made = await request('POST', '/api/coding-agents', {
    id: 'fresh',
    name: 'Fresh',
    runtime: 'codex',
    workspace,
    style,
    permission: 'read-only',
    acknowledgeReads: true,
  })
  expect(made.statusCode, made.body).toBe(409)
  expect(db.sqlite.prepare("SELECT 1 FROM coding_agents WHERE id = 'fresh'").get()).toBeUndefined()
})

test('on a real server engineFor refuses exactly the agents engineOf has no engine for', () => {
  const { engines } = enginePort({ port: recordingPort().port, db, coding })
  for (const runtime of STORED) {
    storeAgent(db, `of-${runtime}`, runtime)
    const refused = () => engines.engineFor(`of-${runtime}`)
    if (engines.engineOf(`of-${runtime}`) === null) expect(refused).toThrow(sentenceOf(runtime))
    else expect(refused).not.toThrow()
  }
  expect(engines.engineFor('lead').engine).toBe('hermes')
})

test.each([false, true])(
  'an id with a profile can’t become a Hermes agent (removed: %s)',
  async (removed) => {
    const create = { id: 'fresh', name: 'Again', role: 'Builds', model: 'm', style }
    const preview = () => request('POST', '/api/agents/preview', { kind: 'create', ...create })
    const allowed = await preview()
    expect(allowed.statusCode, allowed.body).toBe(200)
    // The profile is made between the preview and the start: checked again where the row is written.
    storeProfile(db, 'fresh', 'score', removed)
    const start = { ...create, previewHash: allowed.json().hash }
    for (const response of [await preview(), await request('POST', '/api/agents', start)]) {
      expect(response.statusCode, response.body).toBe(409)
      expect(response.json().error.message).toBe('An agent with this ID already exists.')
    }
    expect(db.sqlite.prepare('SELECT 1 FROM profile_operations').get()).toBeUndefined()
  },
)
