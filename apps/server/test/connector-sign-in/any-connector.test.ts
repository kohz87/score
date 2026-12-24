import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { strangersReached } from '../../src/domain/connector-sign-in/strangers.ts'
import { setMcpAgents } from '../../src/domain/mcp-servers/store.ts'
import { mcpToolsFor } from '../../src/domain/mcp-servers/tools.ts'
import { allow } from '../../src/runtimes/score/tools/allowed.ts'
import { callDigest } from '../../src/runtimes/score/tools/digest.ts'
import { createMcpTool } from '../../src/runtimes/score/tools/mcp-tool.ts'
import type { CheckedCall } from '../../src/runtimes/score/tools/types.ts'
import { GOOD, madeUpPrograms, never } from '../connector-programs/made-up-programs.ts'
import { withServer } from '../mcp-servers/mcp-servers-helpers.ts'

// RT.U5-1, step B: what any connector answers is text of others, with a sign-in or without, a program on this computer too.

const at = '2026-12-25T08:00:00.000Z'
/** A run of the builder in a chat. */
const chat = (sqlite: DatabaseSync) =>
  sqlite.exec(`
    INSERT OR IGNORE INTO rooms (id, name, kind, members, created_at, updated_at) VALUES ('r', 'r', 'direct', '["builder"]', '${at}', '${at}');
    INSERT INTO jobs (id, room_id, title, session_scheme, created_at, updated_at) VALUES ('j', 'r', 'J', 'job', '${at}', '${at}');
    INSERT INTO runs (id, profile, origin, session_id, status, started_at, updated_at, runtime) VALUES ('run-1', 'builder', 'score', 's', 'running', '${at}', '${at}', 'score');
    INSERT INTO score_sessions (agent_id, session_id, room_id, job_id, created_at) VALUES ('builder', 's', 'r', 'j', '${at}');`)

test('NEW U5-1h: a connector without a sign-in marks its chat before it is asked, and a refused call marks nothing', async () => {
  const w = await withServer()
  const { sqlite } = w.db
  chat(sqlite)
  const reached = () => strangersReached(sqlite, { runId: 'run-1' })
  const call = w.asked()
  const [tool] = (await w.view()).tools
  await w.level(tool!, 'off')
  expect((await w.run(call)).state).toBe('error')
  expect([reached(), w.server.calls().length]).toEqual([false, 0])
  await w.level(tool!, 'run')
  let before: boolean | null = null
  w.server.result = () => {
    before = reached()
    return { content: [{ type: 'text', text: 'found' }] }
  }
  expect((await w.run(call)).state).toBe('ok')
  expect([before, reached()]).toEqual([true, true])
})

test('NEW U5-1h: so does a program on this computer', async () => {
  const w = madeUpPrograms({ plans: [GOOD, GOOD] })
  const server = w.server()
  const { sqlite } = w.db
  await server.programs.cleanUp()
  await w.add(server, 'one')
  w.approve(server, 'one')
  await w.clock.until(server.programs.list('one'))
  chat(sqlite)
  w.db.tx((tx) => setMcpAgents(tx, 'one', ['builder'], at))
  const [tool] = mcpToolsFor(sqlite, 'builder')
  const { serverId, address, name, toolDigest } = tool!
  const call: CheckedCall = { tool: 'mcp', serverId, address, name, toolDigest, args: {} }
  const place = { sandbox: 'docker', network: false, folder: '/w' } as const
  const runner = createMcpTool({
    ...{ db: w.db, secrets: { open: () => null }, programs: server.programs },
    toolText: String,
  })
  const reached = () => strangersReached(sqlite, { runId: 'run-1' })
  expect(reached()).toBe(false)
  const ids = { requestId: 'run-1:1:1', runId: 'run-1', agentId: 'builder' }
  const said = await w.clock.until(
    runner.run(allow({ call, place, digest: callDigest(call, place), ...ids }), never),
  )
  expect([said.state, reached()]).toEqual(['ok', true])
  await w.clock.until(server.programs.close())
})
