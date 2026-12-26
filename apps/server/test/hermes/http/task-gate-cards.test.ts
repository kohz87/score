import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../../src/app.ts'
import { loadConfig } from '../../../src/config.ts'
import { SqliteSessionStore } from '../../../src/auth/sqlite-session-store.ts'
import { createHermesPort } from '../../../src/hermes/index.ts'
import { event, setup } from '../bridge/helpers.ts'

let env: ReturnType<typeof setup>
let app: ReturnType<typeof buildApp>
let port: ReturnType<typeof createHermesPort>
let cookie: string
beforeEach(async () => {
  env = setup()
  port = createHermesPort({ mode: 'fake', fakeSpeed: 1, fakeLoop: false, home: env.home })
  app = buildApp({
    config: loadConfig({ SCORE_HOME: env.home }),
    logger: false,
    db: env.db,
    ingest: env.ingest,
    port,
    sessionStore: new SqliteSessionStore(env.db),
  })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
})
afterEach(async () => {
  vi.restoreAllMocks()
  await app.close()
  await env.close()
})
function post(body: object, key?: string, taskId = 'task-1') {
  return app.inject({
    method: 'POST',
    url: `/api/tasks/${taskId}/actions`,
    headers: { cookie, 'x-score-client': 'web', ...(key ? { 'idempotency-key': key } : {}) },
    payload: body,
  })
}

async function card(runId: number) {
  const token = await env.token()
  await env.send(token, [
    event(runId, 'post_tool_call', {
      tool_name: 'terminal',
      args: { command: 'rm demo' },
      kanbanDenial: {
        patternKey: 'delete',
        commandDigest: 'a'.repeat(64),
        taskId: 'task-1',
        runId,
      },
    }),
  ])
}

test('gate #10 unblock closes captured old cards while a new attempt denial remains open', async () => {
  await card(1)
  vi.spyOn(port, 'taskAction').mockImplementation(async () => {
    await card(2)
    return { hermesStatus: 'blocked' }
  })
  expect((await post({ action: 'unblock' })).statusCode).toBe(200)
  expect(
    env.db.sqlite
      .prepare('SELECT kanban_run_id, closed_reason FROM approvals ORDER BY kanban_run_id')
      .all(),
  ).toEqual([
    { kanban_run_id: 1, closed_reason: 'task_moved' },
    { kanban_run_id: 2, closed_reason: null },
  ])
})

test('gate #10 failed unblock retains old cards', async () => {
  await card(1)
  vi.spyOn(port, 'taskAction').mockRejectedValue(new Error('fixture failure'))
  expect((await post({ action: 'unblock' })).statusCode).toBe(500)
  expect(
    env.db.sqlite.prepare('SELECT closed_reason FROM approvals').get()?.closed_reason,
  ).toBeNull()
})
