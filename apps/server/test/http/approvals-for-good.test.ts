import type { McpServer } from '@score/contract'
import { randomBytes } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { sealer } from '../../src/auth/sealing.ts'
import type { SecurityPassword } from '../../src/auth/security-password.ts'
import { loadConfig } from '../../src/config.ts'
import { mcpSecrets } from '../../src/domain/mcp-servers/store.ts'
import { enginePort } from '../../src/engines/registry.ts'
import { registerMcpServerRoutes } from '../../src/http/mcp-servers.ts'
import { absentPort } from '../../src/engines/absent-port.ts'
import { quickPassword } from '../model-providers/model-providers-helpers.ts'
import { asksWorld, ONCE } from '../score/asks-helpers.ts'
import { engineSuite, rows } from '../score/engine-helpers.ts'

// Who may answer a connector's question for good, over the real routes (decision 228).
engineSuite()
const open: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of open.splice(0)) await close()
})
const PASSWORD = 'made-up password'
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148 Safari/604.1'

async function server() {
  const w = await asksWorld()
  w.clock.time = Date.now()
  const security = quickPassword(PASSWORD) as unknown as SecurityPassword
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    ...{
      logger: false,
      port: enginePort({ port: absentPort({ mode: 'fake' }), db: w.db }),
      security,
    },
    ...{ db: w.db, ingest: w.ingest, outbox: w.outbox },
    clock: () => w.clock.now(),
  })
  const secrets = mcpSecrets(() => sealer(randomBytes(32)))
  registerMcpServerRoutes(app, { db: w.db, secrets, security })
  open.push(() => app.close())
  const web = { 'x-score-client': 'web' }
  const paired = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: web },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const send = (
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      ...{ method, url, headers: { ...web, cookie, ...headers } },
      ...(payload && { payload }),
    })
  return { w, send }
}

test('only with the password, only at a computer; its page shows the words, and Remove takes it back', async () => {
  const { w, send } = await server()
  await w.find()
  const step = w.trash(1)
  const mine = await w.card()
  const decide = (id: string, body: object, headers: Record<string, string> = {}) =>
    send('POST', `/api/approvals/${id}/decision`, { choice: 'once', ...body }, headers)
  // It has a subject and a sender: a yes that doesn't say what was shown isn't one.
  expect((await decide(mine.id, {})).statusCode).toBe(400)
  expect((await decide(mine.id, { ticked: [1] })).statusCode).toBe(202)
  await w.outbox.runOnce()
  const theirs = await w.card()
  const good = { ticked: [1], answer: ONCE, remember: true }
  expect((await decide(theirs.id, good)).statusCode).toBe(400)
  expect((await decide(theirs.id, { ...good, password: 'wrong' })).statusCode).toBe(403)
  const right = { ...good, password: PASSWORD }
  expect((await decide(theirs.id, right, { 'user-agent': PHONE })).statusCode).toBe(403)
  expect([w.answered(), w.confirms()]).toEqual([[], []])
  expect((await w.card()).id).toBe(theirs.id)
  const key = { 'idempotency-key': 'one-press' }
  expect((await decide(theirs.id, right, key)).statusCode).toBe(202)
  await w.outbox.runOnce()
  await step
  expect(w.gmail.trashed).toEqual([w.ids[0]])
  const tables = rows(w.db, "SELECT name FROM sqlite_master WHERE type = 'table'")
  for (const { name } of tables)
    expect(JSON.stringify(rows(w.db, `SELECT * FROM "${String(name)}"`))).not.toContain(PASSWORD)

  const page = async () =>
    (await send('GET', '/api/mcp-servers')).json<{ items: McpServer[] }>().items[0]!
  const [kept] = (await page()).answered!
  expect(kept).toMatchObject({ tool: 'trash_thread', answer: 'ALLOW_ONCE' })
  expect(kept!.words.flat()).toContainEqual({ open: 'what' })
  const url = `/api/mcp-servers/gmail/answered/${kept!.id}`
  expect((await send('DELETE', url)).json()).toMatchObject({ id: 'gmail', answered: [] })
  expect((await send('DELETE', url)).statusCode).toBe(404)
  expect(w.answered()).toEqual([])
})

test('on a phone the question itself is still answered, for this once', async () => {
  const { w, send } = await server()
  await w.find()
  const step = w.trash(1)
  for (const body of [{ ticked: [1] }, { ticked: [1], answer: ONCE }]) {
    const { id } = await w.card()
    const url = `/api/approvals/${id}/decision`
    const said = await send('POST', url, { choice: 'once', ...body }, { 'user-agent': PHONE })
    expect(said.statusCode).toBe(202)
    await w.outbox.runOnce()
  }
  await step
  expect([w.gmail.trashed, w.answered()]).toEqual([[w.ids[0]], []])
})
