import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { insertRoom } from '../../src/domain/rooms.ts'
import { readTaskRow, type TaskRow } from '../../src/domain/score-tasks/rows.ts'
import { createTask, moveTask } from '../../src/domain/score-tasks/store.ts'
import { HttpError } from '../../src/errors.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { TASK_MAKE_TOOLS, TASK_TOOLS, TASKS_PER_HOUR } from '../../src/mcp/handlers/tasks.ts'
import type { Caller, HandlerDeps } from '../../src/mcp/handlers/types.ts'
import { storeAgent, storeProfile } from '../engines/engines-helpers.ts'
import { engineTakesWork } from '../engines/own-work-helpers.ts'
import { exchangeHarness } from '../domain/exchange-harness.ts'

// R5-6d: `tasks.create` never starts work outside the agent's own lead: a task starts by itself only for a member of the
// group chat whose open job its maker is leading, from a turn of that job.

const AGENTS = ['lead', 'builder', 'reviewer', 'designer']
const HOUR = 60 * 60 * 1000
let h: ReturnType<typeof exchangeHarness>
let ingest: Ingest
let access: McpAccessStore
let now: number
let back: () => void

beforeEach(() => {
  back = engineTakesWork('codex', false)
  h = exchangeHarness()
  now = Date.parse('2026-12-23T08:00:00.000Z')
  ingest = createIngest(h.db, { clock: () => now })
  access = new McpAccessStore(h.db, () => now)
  storeAgent(h.db, 'coder', 'codex')
  storeProfile(h.db, 'gone', 'score', true)
  const runtimes: Record<string, string> = { coder: 'codex', gone: 'score' }
  for (const id of [...AGENTS, 'coder', 'gone', 'outsider'])
    sql(
      'INSERT INTO agents_proj (id, detail) VALUES (?, ?)',
      ...[id, JSON.stringify({ runtime: runtimes[id] ?? 'hermes' })],
    )
  // `lead` leads both; `reviewer` and `designer` aren't in the second.
  room('small', 'room', ['lead', 'builder'])
  room('dm-lead', 'direct', ['lead'])
  for (const id of AGENTS) access.patch(id, { enabled: true, writesEnabled: true })
})
afterEach(async () => {
  await ingest.close()
  h.close()
  back()
})

function room(id: string, kind: 'room' | 'direct', members: string[]) {
  const at = new Date(now).toISOString()
  insertRoom(h.db.sqlite, { id, name: id, kind, leadAgentId: 'lead', members }, at)
}
const sql = (text: string, ...args: (string | number | null)[]) =>
  h.db.sqlite.prepare(text).run(...args)

type JobState = 'open' | 'working' | 'waiting_on_you' | 'done' | 'default'
let n = 0
/** A running turn of the agent in the chat, in a job of that state (or in none: the chat's ordinary talk). */
function turn(agentId: string, roomId: string, state: JobState, helper = false): string {
  const run = `run-t${++n}`
  h.ask(agentId, `m-${n}`)
  const started = h.start(agentId)
  let jobId = (
    h.db.sqlite.prepare('SELECT id FROM jobs WHERE room_id = ? AND is_default = 1').get(roomId) as {
      id: string
    }
  ).id
  if (state !== 'default') {
    jobId = `job-${n}`
    sql(
      `INSERT INTO jobs (id, room_id, title, session_scheme, state, is_default, created_at, updated_at) VALUES (?, ?, 'Job', 'job', ?, 0, ?, ?)`,
      ...[jobId, roomId, state, new Date(now).toISOString(), new Date(now).toISOString()],
    )
  }
  sql('UPDATE message_runs SET room_id = ?, job_id = ? WHERE turn_id = ?', roomId, jobId, started.turnId) // prettier-ignore
  // A helper's run is a run of its own that no message asked for.
  if (!helper) return started.runId
  sql(
    "INSERT INTO runs (id, profile, origin, status, started_at, updated_at) VALUES (?, ?, 'score', 'running', ?, ?)",
    ...[run, agentId, new Date(now).toISOString(), new Date(now).toISOString()],
  )
  return run
}
const engine = (agentId: string, runId: string): Caller =>
  ({ agentId, via: 'engine', reply: 'sr_1:1', runId, assertOpen: () => undefined }) as Caller
const mcp = (agentId: string): Caller => ({ agentId, via: 'mcp' })

const tool = TASK_MAKE_TOOLS[0]!
async function make(caller: Caller, args: object = {}): Promise<TaskRow> {
  const deps = { db: h.db, access, ingest, clock: () => now } as unknown as HandlerDeps
  const made = (await tool.run(caller, { title: 'Look', ...args }, deps)) as { id: string }
  return readTaskRow(h.db.sqlite, made.id)!
}
const count = () =>
  (h.db.sqlite.prepare('SELECT count(*) AS n FROM score_tasks').get() as { n: number }).n

test('a task of a lead for its teammate starts by itself, in the chat of the job', async () => {
  const made = await make(engine('lead', turn('lead', 'team', 'working')), { assignee: 'builder' })
  expect(made).toMatchObject({
    ...{ origin: 'agent', created_by: 'lead', assignee: 'builder', room_id: 'team' },
    ...{ status: 'ready' },
  })
})

test('RT.CC-1: a task made in work that no person began says so, until a person starts it', async () => {
  const source = { app: 'Test', ref: 'one', title: null, link: null, triggerId: 'one', missing: [] }
  for (const [kind, began] of [
    [null, null],
    ['schedule', 'schedule'],
    ['trigger', 'outside'],
  ] as const) {
    const run = turn('lead', 'team', 'working')
    // The turn answers the opening of its job.
    sql(
      'UPDATE messages SET job_id = (SELECT job_id FROM message_runs WHERE run_id = ?1) WHERE id = (SELECT chain_id FROM message_runs WHERE run_id = ?1)',
      run,
    )
    if (kind)
      sql(
        'UPDATE jobs SET source = ? WHERE id = (SELECT job_id FROM message_runs WHERE run_id = ?)',
        ...[JSON.stringify({ ...source, kind }), run],
      )
    const { id } = await make(engine('lead', run), { assignee: 'builder' })
    const stored = () => h.db.sqlite.prepare('SELECT began FROM score_tasks WHERE id = ?').get(id)
    expect(stored(), String(kind)).toEqual({ began })
    const at = new Date(now).toISOString()
    h.db.tx((sqlite) => moveTask(sqlite, id, 'block', at))
    expect(stored(), String(kind)).toEqual({ began })
    h.db.tx((sqlite) => moveTask(sqlite, id, 'unblock', at, { author: 'you' }))
    expect(stored(), String(kind)).toEqual({ began: null })
    sql("UPDATE jobs SET state = 'done' WHERE is_default = 0")
    sql("UPDATE message_runs SET state = 'completed' WHERE run_id = ?", run)
  }
})

test('R5-6d: anything else waits for the person, and nobody else’s chat gets it', async () => {
  let started = 0
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('lead', 'lead', 'lead', 'builder'),
      fc.option(fc.constantFrom('team', 'team', 'small', 'dm-lead'), { nil: null }),
      fc.constantFrom<JobState>('open', 'working', 'waiting_on_you', 'done', 'default'),
      fc.option(fc.constantFrom('lead', 'builder', 'reviewer', 'outsider'), { nil: undefined }),
      fc.constantFrom('engine', 'engine', 'helper', 'mcp', 'mcp of two turns'),
      async (maker, asked, state, assignee, how) => {
        for (const table of ['score_task_activity', 'score_task_links', 'score_tasks'])
          h.db.sqlite.exec(`DELETE FROM ${table}`)
        h.db.sqlite.exec("UPDATE message_runs SET state = 'completed' WHERE state = 'active'")
        const roomId = asked === 'dm-lead' && maker !== 'lead' ? 'small' : asked
        const run = roomId === null ? null : turn(maker, roomId, state, how === 'helper')
        if (how === 'mcp of two turns') turn(maker, 'small', 'working')
        const caller = how.startsWith('mcp') ? mcp(maker) : engine(maker, run ?? 'run-none')
        const made = await make(caller, assignee === undefined ? {} : { assignee })

        const members = { team: AGENTS, small: ['lead', 'builder'], 'dm-lead': ['lead'] }
        // Known to come from that chat: the engine's own run of the turn, or the only turn an MCP client can mean.
        const place =
          (how === 'engine' || how === 'mcp') && roomId !== null
            ? { id: roomId, members: members[roomId] }
            : how === 'mcp of two turns' && roomId === null
              ? { id: 'small', members: members.small }
              : null
        const leads =
          maker === 'lead' &&
          place !== null &&
          place.id !== 'dm-lead' &&
          (how === 'mcp of two turns' || ['open', 'working', 'waiting_on_you'].includes(state))
        const inPlace = place !== null && assignee !== undefined && place.members.includes(assignee)
        expect(made.created_by).toBe(maker)
        // A helper over MCP can't be told from its agent; from the engine it has no chat at all.
        if (how !== 'helper') expect(made.wanted).toBe(leads && inPlace)
        else expect([made.wanted, made.room_id]).toEqual([false, null])
        if (made.room_id !== null) expect(made.room_id).toBe(place?.id)
        if (!inPlace && assignee !== undefined) expect(made.room_id).toBeNull()
        if (made.wanted) started += 1
      },
    ),
    { numRuns: 150 },
  )
  expect(started).toBeGreaterThan(10)
}, 30_000)

const refusal = async (work: Promise<unknown>) => {
  const error: unknown = await work.then(
    () => null,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(HttpError)
  return [(error as HttpError).status, (error as HttpError).code]
}

test('without the switch, or when it went off while the call waited, nothing is made', async () => {
  access.patch('builder', { writesEnabled: false })
  expect(await refusal(make(mcp('builder')))).toEqual([403, 'mcp_writes_off'])
  const stopped = {
    ...{ agentId: 'lead', via: 'engine' as const, runId: 'run-1' },
    reply: 'sr_1:1',
    assertOpen() {
      throw new HttpError(409, 'turn_over', 'Stopped.')
    },
  }
  expect(await refusal(make(stopped))).toEqual([409, 'turn_over'])
  expect(count()).toBe(0)
})

test('the 21st in an hour is refused, also when many are sent at once, and only that agent’s count', async () => {
  const all = await Promise.allSettled(Array.from({ length: 25 }, () => make(mcp('builder'))))
  expect(all.filter(({ status }) => status === 'fulfilled')).toHaveLength(TASKS_PER_HOUR)
  expect(await refusal(make(mcp('builder')))).toEqual([429, 'rate_limited'])
  await make(mcp('lead'))
  now += HOUR + 1
  await make(mcp('builder'))
  expect(count()).toBe(TASKS_PER_HOUR + 2)
})

test('an agent that can’t have a task is refused: Codex, removed, unknown', async () => {
  expect(await refusal(make(mcp('lead'), { assignee: 'coder' }))).toEqual([422, 'unsupported'])
  expect(await refusal(make(mcp('lead'), { assignee: 'gone' }))).toEqual([409, 'conflict'])
  expect(await refusal(make(mcp('lead'), { assignee: 'nobody' }))).toEqual([400, 'bad_request'])
  expect(count()).toBe(0)
})

test('it can wait only for tasks its maker may know, so no title or result of another chat leaks', async () => {
  const at = new Date(now).toISOString()
  const theirs = h.db.tx((sqlite) =>
    createTask(
      sqlite,
      { title: 'Secret', createdBy: 'you', origin: 'person', assignee: 'reviewer', wanted: false },
      at,
    ),
  ).task
  const say = (id: string) => refusal(make(mcp('builder'), { dependsOn: [id] }))
  // The same answer whether it exists or not.
  expect(await say(theirs.id)).toEqual([400, 'bad_request'])
  expect(await say('st_nothing')).toEqual([400, 'bad_request'])
  const own = await make(mcp('builder'))
  expect((await make(mcp('builder'), { dependsOn: [own.id] })).id).toBeTruthy()
  // Of the chat its turn is in, it may.
  sql("UPDATE score_tasks SET room_id = 'team' WHERE id = ?", theirs.id)
  const run = turn('builder', 'team', 'working')
  expect((await make(engine('builder', run), { dependsOn: [theirs.id] })).id).toBeTruthy()
})

test('a comment says it came over MCP only when it did, and a stopped turn can’t write one', async () => {
  const said: unknown[] = []
  const port = { taskAction: async (req: { text?: string }) => void said.push(req.text) }
  const deps = { db: h.db, access, ingest, port, clock: () => now } as unknown as HandlerDeps
  const { id } = await make(mcp('builder'), { assignee: 'builder' })
  const comment = TASK_TOOLS.find(({ name }) => name === 'tasks.comment')!
  const say = async (caller: Caller) => comment.run(caller, { taskId: id, text: 'Done' }, deps)
  await say(mcp('builder'))
  await say(engine('builder', 'run-1'))
  expect(said).toEqual(['[via MCP] Done', 'Done'])
  const over = () => {
    throw new HttpError(409, 'turn_over', 'Stopped.')
  }
  expect(
    await refusal(
      say({ agentId: 'builder', via: 'engine', reply: 'sr_1:1', runId: 'run-1', assertOpen: over }),
    ),
  ).toEqual([409, 'turn_over'])
  expect(said).toHaveLength(2)
})
