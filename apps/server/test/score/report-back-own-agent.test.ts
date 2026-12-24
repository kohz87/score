import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { canonicalJson, reportBackOf } from '../../src/domain/triggers/report-back.ts'
import { reserveMessageRun } from '../../src/domain/message-runs.ts'
import { AT, engineSuite, rows } from './engine-helpers.ts'
import { MCP } from './gate-helpers.ts'
import { step, toolsWorld } from './tools-loop-helpers.ts'

// RT.U3-16: the report-back of one of Score's own agents. Hermes leaves its record in `session_tool_calls`; Score's own agents
// run their tools here, so until now their reports always ended as "not confirmed".

engineSuite()

const ARGS = { text: 'Fixed.', ticket: 'TCK-142' }
const MODEL_NAME = `mcp_${MCP.serverId}_${MCP.name}`

test.each([
  ['by the name of its server', MCP.name, ARGS, 'ok', 'confirmed'],
  ['by the name the agent sees', MODEL_NAME, ARGS, 'ok', 'confirmed'],
  ['with other words', MCP.name, { ...ARGS, text: 'Not yet.' }, 'ok', 'not_confirmed'],
  ['by another tool', 'add_comment', ARGS, 'ok', 'not_confirmed'],
  ['when the tool failed', MCP.name, ARGS, 'error', 'not_confirmed'],
] as const)('a report %s', async (_, tool, args, ends, expected) => {
  const world = toolsWorld({
    script: (n) =>
      n === 1 ? step('', { callId: 'c', name: MODEL_NAME, args }) : step('Reported.'),
    output: () => ({ state: ends, text: 'said' }),
  })
  const { sqlite } = world.db
  sqlite.exec(`INSERT INTO mcp_servers (id, label, url, origin, created_at, updated_at)
      VALUES ('${MCP.serverId}', 'x', '${MCP.address}', '${new URL(MCP.address).origin}', '${AT}', '${AT}');
    INSERT INTO mcp_server_tools (server_id, name, input_schema, digest, level, seen_at)
      VALUES ('${MCP.serverId}', '${MCP.name}', '{}', '${MCP.toolDigest}', 'run', '${AT}');
    INSERT INTO mcp_server_agents VALUES ('${MCP.serverId}', 'builder')`)
  const runId = await world.start()
  await world.over(runId)
  expect(rows(world.db, 'SELECT state FROM score_tool_runs')).toEqual([{ state: ends }])
  // The turn that was asked to report, as `reportBack` leaves it.
  const digest = createHash('sha256').update(canonicalJson(ARGS)).digest('hex')
  const chat = String(
    rows(world.db, "SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = 'builder'")[0]![
      'id'
    ],
  )
  sqlite.exec(`
    INSERT INTO jobs (id, room_id, title, state, is_default, session_scheme, created_at, updated_at, source, report_back)
      VALUES ('job', '${chat}', 'A', 'working', 0, 'job', '${AT}', '${AT}',
        '{"app":"Portal","ref":"1","title":null,"link":null,"triggerId":"t","missing":[]}',
        '${JSON.stringify({ state: 'sending', tool, digest, turnId: 'turn', at: AT })}');
    INSERT INTO triggers (id, name, app, secret_sealed, mapping, template, report_back, created_at, updated_at)
      VALUES ('t', 'T', 'Portal', 'x', '{"ref":"id"}', 'Go',
        '${JSON.stringify({ mode: 'fixed', tool, args: '{}' })}', '${AT}', '${AT}');
    INSERT INTO messages (id, room_id, job_id, author_kind, "to", parts, refs, streaming, created_at, updated_at)
      VALUES ('m', '${chat}', 'job', 'you', '[]', '[]', '[]', 0, '${AT}', '${AT}')`)
  const reply = reserveMessageRun(
    sqlite,
    {
      ...{ parentMessageId: 'm', roomId: chat, jobId: 'job', agentId: 'builder', chainId: 'm' },
      ...{ hop: 0, input: 'Report back', agents: ['builder'] },
    },
    AT,
  )
  const turnId = String(
    rows(world.db, 'SELECT turn_id FROM message_runs WHERE message_id = ?', reply)[0]!['turn_id'],
  )
  // That turn is the one that ran.
  sqlite.prepare('UPDATE message_runs SET run_id = NULL WHERE run_id = ?').run(runId)
  sqlite
    .prepare("UPDATE message_runs SET state = 'completed', run_id = ? WHERE turn_id = ?")
    .run(runId, turnId)
  sqlite
    .prepare("UPDATE jobs SET report_back = json_set(report_back, '$.turnId', ?) WHERE id = 'job'")
    .run(turnId)
  expect(reportBackOf(sqlite, 'job')).toMatchObject({ state: expected, tool })
  // The call belongs to that run: without it, however alike, it confirms nothing.
  sqlite.prepare('UPDATE message_runs SET run_id = NULL WHERE turn_id = ?').run(turnId)
  expect(reportBackOf(sqlite, 'job')).toMatchObject({ state: 'not_confirmed' })
})
