import { expect, test } from 'vitest'
import { mcpServerRow, patchMcpServer } from '../../src/domain/mcp-servers/store.ts'
import { mcpToolsFor } from '../../src/domain/mcp-servers/tools.ts'
import { addOverride } from '../../src/domain/team-rules.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import { AT, engineSuite } from './engine-helpers.ts'
import { DANGEROUS, DOCKER, gateOn, openRun, tick } from './gate-helpers.ts'

// Each condition for a start, alone: the person said yes, the call waits for its place, and then one thing isn't true.

engineSuite()

async function approvedThen(change: string) {
  const place = Promise.withResolvers<void>()
  const world = gateOn(undefined, { resume: () => place.promise })
  const { sqlite } = world.db
  const asked = world.shell(openRun(world.db, 'r'), DANGEROUS)
  expect(await world.answer('once')).toBe(true)
  // The database refuses most of these by itself; here the gate has to.
  sqlite.exec('DROP TRIGGER approvals_score_decided_once')
  sqlite.exec(change)
  place.resolve()
  const answer = await asked
  expect(world.toolRows()).toHaveLength(answer.do === 'run' ? 1 : 0)
  // Refused by the gate itself, not by the database after it.
  expect(world.errors).toEqual([])
  return answer.do
}

test('with every condition true it starts', async () => {
  expect(await approvedThen('')).toBe('run')
})

test.each([
  ['the row is there', 'DELETE FROM approval_deliveries; DELETE FROM approvals'],
  [
    'the row is a Score agent’s',
    "UPDATE approvals SET origin = 'score-run', target_kind = 'run_request'",
  ],
  ['the row is this agent’s', "UPDATE approvals SET profile = 'lead'"],
  ['the row is this run’s', "UPDATE approvals SET run_id = 'other'"],
  ['the row is this request’s', "UPDATE approvals SET request_id = 'r:1:2'"],
  ['the row is approved', "UPDATE approvals SET status = 'denied'"],
  ['the choice is once or session', "UPDATE approvals SET decision_choice = 'deny'"],
  ['the person decided', "UPDATE approvals SET decision_by = 'elsewhere'"],
  ['the row isn’t closed', "UPDATE approvals SET closed_reason = 'run_ended'"],
  ['the answer was applied', "UPDATE approval_deliveries SET state = 'unknown'"],
  ['the digest is the call’s', `UPDATE approvals SET command_digest = '${'b'.repeat(64)}'`],
  ['the run is open', "UPDATE runs SET status = 'completed'"],
  ['the run is Score’s', "UPDATE runs SET runtime = 'codex'"],
  [
    'no Never rule matches',
    "INSERT INTO agent_rule_overrides (agent_id, kind, value) VALUES ('builder', 'extra_never', 'rm*')",
  ],
  ['the network is as it was', 'UPDATE agent_profiles SET network = 1'],
  ['the sandbox is as it was', "UPDATE agent_profiles SET sandbox = 'local'"],
  ['the folder is as it was', "UPDATE agent_profiles SET workspace = '/work/other'"],
  ['the agent is there', "UPDATE agent_profiles SET removed_at = '2026-12-22T00:00:00.000Z'"],
])('no start unless %s', async (_, change) => {
  expect(await approvedThen(change)).not.toBe('run')
})

/** A call of an outside tool whose card waits. */
async function toolAsked(path = 'mcp') {
  const world = gateOn()
  const { sqlite } = world.db
  const at = '2026-12-22T00:00:00.000Z'
  sqlite.exec(`
    INSERT INTO mcp_servers (id, label, url, origin, created_at, updated_at)
      VALUES ('files', 'x', 'https://tools.example/${path}', 'https://tools.example', '${at}', '${at}');
    INSERT INTO mcp_server_tools (server_id, name, input_schema, digest, level, seen_at)
      VALUES ('files', 'list', '{}', '${'c'.repeat(64)}', 'ask', '${at}');
    INSERT INTO mcp_server_agents VALUES ('files', 'builder')`)
  const [tool] = mcpToolsFor(sqlite, 'builder')
  const run = { ...openRun(world.db, 'r'), place: DOCKER, table: nameTable([tool!]) }
  const call = {
    requestId: 'r:1:1',
    runId: 'r',
    step: 1,
    call: 1,
    name: 'mcp_files_list',
    args: {},
  }
  const asked = world.gate.ask(call, run, new AbortController().signal)
  await tick()
  return { world, sqlite, asked, at }
}

test('a tool that stopped being available while its card waited doesn’t start', async () => {
  const { world, sqlite, asked } = await toolAsked()
  sqlite.exec("UPDATE mcp_server_tools SET level = 'off'")
  await world.answer('once')
  expect(await asked).toMatchObject({ do: 'refused' })
})

test('a yes to a card of one path doesn’t start the tool at another path of the host', async () => {
  const { world, sqlite, asked, at } = await toolAsked()
  const [card] = world.cards()
  expect(JSON.parse(String(card!['command']))).toMatchObject({
    address: 'https://tools.example/mcp',
  })
  expect(card!['grant_text']).toBe(
    'every use of “list” of x (https://tools.example/mcp) in this job',
  )
  patchMcpServer(sqlite, { ...mcpServerRow(sqlite, 'files')!, url: 'https://tools.example/b' }, at)
  expect(await world.answer('session')).toBe(true)
  expect(await asked).toMatchObject({ do: 'refused' })
})

test('a path that looks like a key is hidden on the card, and the tool can still be allowed', async () => {
  const { world, asked } = await toolAsked(['sk', '-or-', 'a1'.repeat(16)].join(''))
  const [card] = world.cards()
  expect(card!['command']).toContain('"address": "https://tools.example/[redacted]"')
  expect(card!['grant_text']).toBe(
    'every use of “list” of x (https://tools.example/[redacted]) in this job',
  )
  await world.answer('once')
  expect(await asked).toMatchObject({ do: 'run' })
})

test.each([
  ['session', { sessionId: 'other' }],
  ['job', { jobId: 'other' }],
  ['agent', { agentId: 'lead' }],
  ['run', { runId: 'other' }],
])('a call without a card needs an open run of this %s too', async (_, over) => {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  expect((await world.shell({ ...run, ...over }, 'ls')).do).not.toBe('run')
  expect(world.toolRows()).toEqual([])
})

test.each(['completed', 'failed', 'cancelled', 'interrupted'])(
  'nothing starts in a run that is %s, and a waiting call notices it',
  async (status) => {
    const world = gateOn()
    const run = openRun(world.db, 'r')
    const asked = world.shell(run, DANGEROUS)
    await tick()
    world.db.sqlite.prepare('UPDATE runs SET status = ?').run(status)
    await world.falseWake(String(world.cards()[0]!['id']))
    expect(await asked).toEqual({ do: 'stopped' })
    expect(await world.shell(run, 'ls', 2)).toEqual({ do: 'stopped' })
    expect(world.toolRows()).toEqual([])
  },
)

test('R3-7b: a Never rule and a changed place hold for the card that waits, and for the next call', async () => {
  const world = gateOn()
  const run = openRun(world.db, 'r')
  const first = world.shell(run, DANGEROUS)
  await tick()
  world.db.tx((sqlite) => addOverride(sqlite, 'builder', 'extra_never', 'rm*', AT))
  await world.answer('session')
  // The person did allow it, so it isn't said that they didn't.
  expect(await first).toEqual({ do: 'refused', text: "The agent's settings changed." })
  expect(world.cards()).toMatchObject([{ decision_choice: null, status: 'withdrawn' }])
  world.db.sqlite.exec('UPDATE agent_profiles SET network = 1')
  expect(await world.shell(run, 'ls', 2)).toEqual({
    do: 'refused',
    text: "Where this agent works was changed, so this call didn't run.",
  })
  expect(world.toolRows()).toEqual([])
})
