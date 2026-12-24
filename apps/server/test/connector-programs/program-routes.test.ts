import type { McpServer, McpTool } from '@score/contract'
import { expect, test } from 'vitest'
import { createTurnTools, LISTING_MAX_AGE_MS } from '../../src/domain/mcp-servers/listing.ts'
import { PASSWORD, refusal, world, type Method } from '../mcp-servers/mcp-servers-helpers.ts'
import { GOOD, madeUpPrograms, runtimeCode, VALUE, type MadeUpProgram } from './made-up-programs.ts'

// The routes of connectors that are programs, and their tools as an agent uses them (contract section 24).

const words = {
  ...{
    command: 'made-up',
    args: ['notes', 'v1'],
    network: 'none',
    folders: [],
    password: PASSWORD,
  },
  env: [{ name: 'TOKEN', value: VALUE }],
}
const body = { id: 'notes', label: 'Notes', ...words }
async function setUp(plans: MadeUpProgram[] = []) {
  let made: ReturnType<typeof madeUpPrograms> | undefined
  let at: ReturnType<ReturnType<typeof madeUpPrograms>['server']> | undefined
  const w = await world(undefined, (db) => {
    made = madeUpPrograms({ db, plans })
    at = made.server()
    return at.programs
  })
  const { clock } = made!
  await at!.programs.cleanUp()
  const request = (...asked: Parameters<typeof w.request>) => clock.until(w.request(...asked))
  const digest = async () => (await w.view()).program!.digest
  return {
    ...{ ...w, request, digest, clock, m: made!, programs: at!.programs },
    async approve() {
      const answer = await request('POST', '/notes/program/approve', { digest: await digest(), password: PASSWORD }) // prettier-ignore
      expect(answer.statusCode, answer.body).toBe(200)
    },
    async ready() {
      expect((await request('POST', '/programs', body)).statusCode).toBe(201)
      await this.approve()
      expect((await request('POST', '/notes/test', {})).statusCode).toBe(200)
      await request('PUT', '/notes/agents', { agentIds: ['builder'] })
    },
    async allowTool({ name, digest: of }: McpTool) {
      const level = { level: 'run', digest: of, password: PASSWORD }
      expect((await request('PUT', `/notes/tools/${name}`, level)).statusCode).toBe(200)
    },
    end: () => clock.until(at!.programs.close()),
  }
}

test('added, approved, tested, used by an agent, changed and removed', async () => {
  const w = await setUp()
  const made = await w.request('POST', '/programs', body)
  expect(made.json()).toMatchObject({
    ...{ id: 'notes', label: 'Notes', local: true, auth: 'none', hasSecret: false, tools: [] },
    program: { ...{ command: 'made-up', args: ['notes', 'v1'], env: ['TOKEN'], state: 'approve' } },
  })
  expect(refusal(await w.request('POST', '/notes/test', {}))).toEqual([502, 'mcp_error'])
  expect(w.m.boxes).toEqual([])
  await w.approve()
  await w.request('PUT', '/notes/agents', { agentIds: ['builder'] })
  const tested = (await w.request('POST', '/notes/test', {})).json<McpServer>()
  expect(tested).toMatchObject({
    program: { state: 'ready', running: true, said: 'ready with [redacted]' },
    tools: [{ name: 'say', level: 'ask' }],
  })
  const call = w.asked('say', {})
  expect(w.gate(call)).toMatchObject({ do: 'ask' })
  expect(await w.clock.until(w.run(call))).toMatchObject({
    ...{ state: 'ok', text: expect.stringContaining('notes v1') as string },
  })
  // Another command: the tools ask again, what a model was shown fits no more, and nothing runs.
  await w.allowTool(tested.tools[0]!)
  expect(w.gate(call)).toMatchObject({ do: 'run' })
  const put = { ...words, args: ['notes', 'v2'], env: [{ name: 'TOKEN' }] }
  const changed = await w.request('PUT', '/notes/program', put)
  expect(changed.json()).toMatchObject({ program: { state: 'approve', running: false } })
  expect(w.gate(call)).toMatchObject({ do: 'error' })
  expect(await w.clock.until(w.run(call))).toMatchObject({ state: 'error' })
  expect(() => w.asked('say', {})).toThrow()
  await w.approve()
  await w.request('POST', '/notes/test', {})
  expect(w.gate(w.asked('say', {}))).toMatchObject({ do: 'ask' })
  expect((await w.request('DELETE', '/notes')).statusCode).toBe(204)
  await w.clock.pass(5_000)
  expect(w.m.living()).toEqual([])
  expect(w.db.sqlite.prepare('SELECT 1 FROM connector_programs').all()).toEqual([])
  expect(refusal(await w.request('POST', '/programs', body))).toEqual([409, 'conflict'])
  expect(w.m.wrong).toEqual([])
  await w.end()
})

test('every write needs the paired browser; storing, changing and approving need the password too', async () => {
  const w = await setUp()
  await w.request('POST', '/programs', body)
  const digest = await w.digest()
  const writes: [Method, string, Record<string, unknown>][] = [
    ['POST', '/programs', { ...body, id: 'other' }],
    ['PUT', '/notes/program', words],
    ['POST', '/notes/program/fetch', { digest }],
    ['POST', '/notes/program/approve', { digest, password: PASSWORD }],
  ]
  for (const [method, url, payload] of writes) {
    expect(refusal(await w.request(method, url, payload, { cookie: '' })), url).toEqual([
      401,
      'not_paired',
    ])
    if (!('password' in payload)) continue
    const wrong = await w.request(method, url, { ...payload, password: 'another' })
    expect(wrong.statusCode, url).toBeGreaterThanOrEqual(400)
    const without = { ...payload, password: undefined }
    expect((await w.request(method, url, without)).statusCode, url).toBe(400)
  }
  expect(await w.digest()).toBe(digest)
  expect((await w.view()).program?.state).toBe('approve')
  // Another digest than the one the page showed.
  const other = { digest: 'a'.repeat(64), password: PASSWORD }
  expect(refusal(await w.request('POST', '/notes/program/approve', other))).toEqual([409, 'conflict']) // prettier-ignore
  // The routes of a server with an address do nothing to a program but rename it.
  for (const change of [
    { url: 'https://x.example/' },
    { local: false, password: PASSWORD },
    { auth: 'bearer', secret: 'made-up secret', password: PASSWORD },
  ])
    // prettier-ignore
    expect((await w.request('PATCH', '/notes', change)).statusCode).toBeGreaterThanOrEqual(400)
  expect((await w.request('PATCH', '/notes', { label: 'New' })).json()).toMatchObject({ label: 'New' }) // prettier-ignore
  expect(await w.digest()).toBe(digest)
  await w.end()
})

test.each([
  [{ command: 'sh', args: ['-c', 'x'] }, 422],
  [{ command: 'npx', args: ['notes'] }, 422],
  [{ command: 'npx', args: ['notes@latest'] }, 422],
  [{ args: ['notes', VALUE] }, 422],
  [{ label: `is ${VALUE}` }, 422],
  [{ env: [{ name: 'PATH', value: '/x' }] }, 422],
  [{ env: [{ name: 'A', value: 'x' }, { name: 'A', value: 'y' }] }, 400],
  [{ args: ['a\nb'] }, 400],
  [{ args: ['a\u202eb'] }, 400],
  [{ command: 'program://x' }, 422],
  [{ network: 'all' }, 400],
])('%j is refused', async (over, status) => {
  const w = await setUp()
  const answer = await w.request('POST', '/programs', { ...body, ...over })
  expect(answer.statusCode, answer.body).toBe(status)
  expect(await w.view()).toBeUndefined()
  await w.end()
}) // prettier-ignore

test('an old value isn’t in what the model reads, also when the person changes it meanwhile', async () => {
  // Too short for the list of all secrets, which would find a longer one anyway.
  const old = 'short-old-1'
  const w = await setUp([{ ...GOOD, callMs: 100, polite: false, says: `it is ${old}, still` }])
  await w.request('POST', '/programs', { ...body, env: [{ name: 'TOKEN', value: old }] })
  await w.approve()
  await w.request('POST', '/notes/test', {})
  await w.request('PUT', '/notes/agents', { agentIds: ['builder'] })
  await w.allowTool((await w.view()).tools[0]!)
  const said = w.run(w.asked('say', {}))
  await w.clock.pass(50)
  const put = { ...words, env: [{ name: 'TOKEN', value: 'short-new-2' }] }
  expect((await w.request('PUT', '/notes/program', put)).statusCode).toBe(200)
  const { state, text } = await w.clock.until(said)
  expect([state, text]).toEqual(['ok', expect.stringContaining('it is [redacted], still')])
  await w.end()
})

test('a server with an address can’t be made at a program’s address', async () => {
  const w = await setUp()
  const server = { id: 'x', label: 'X', url: 'program://notes/1', local: true, auth: 'none', password: PASSWORD } // prettier-ignore
  expect((await w.request('POST', '', server)).statusCode).toBeGreaterThanOrEqual(400)
  await w.end()
})

test('a package is fetched for exactly what was shown, and the yes comes after that', async () => {
  const w = await setUp()
  const npx = { ...body, command: 'npx', args: ['notes@1.2.3', 'v1'], network: 'internet' }
  const made = (await w.request('POST', '/programs', npx)).json<McpServer>()
  expect(made.program).toMatchObject({
    ...{ state: 'fetch', code: null, fetches: { from: 'npm', name: 'notes', version: '1.2.3' } },
  })
  const { digest } = made.program!
  const yes = { digest, password: PASSWORD }
  expect(refusal(await w.request('POST', '/notes/program/approve', yes))).toEqual([409, 'conflict'])
  const other = { digest: 'b'.repeat(64) }
  expect(refusal(await w.request('POST', '/notes/program/fetch', other))).toEqual([409, 'conflict'])
  w.m.disk.code = { ...runtimeCode(), folder: 'code-0123456789abcdef' }
  const fetched = (await w.request('POST', '/notes/program/fetch', { digest })).json<McpServer>()
  expect(fetched.program).toMatchObject({ state: 'approve', code: { files: 1, bytes: 1 } })
  expect(fetched.program!.digest).not.toBe(digest)
  await w.approve()
  // Its copy was changed on the disk: nobody is offered that for approval.
  w.m.disk.code = { ...w.m.disk.code, hash: 'c'.repeat(64) }
  const tested = await w.request('POST', '/notes/test', {})
  expect(tested.json()).toMatchObject({
    error: { message: expect.stringContaining('isn’t what you approved') as string },
  })
  expect((await w.view()).program?.state).toBe('ready')
  expect(w.m.boxes).toEqual([])
  await w.end()
})

test('this computer’s own program was replaced: it waits for a new yes, and its tools ask again', async () => {
  const w = await setUp()
  await w.ready()
  await w.allowTool((await w.view()).tools[0]!)
  await w.clock.pass(11 * 60_000)
  const { length } = w.m.boxes
  w.m.disk.code = runtimeCode('d'.repeat(64))
  expect(await w.clock.until(w.run(w.asked('say', {})))).toMatchObject({
    ...{ state: 'error', text: expect.stringContaining('approve it again') as string },
  })
  expect(w.m.boxes).toHaveLength(length)
  expect(await w.view()).toMatchObject({ program: { state: 'approve' }, tools: [{ level: 'ask' }] })
  await w.end()
})

test('a turn asks a program for its tools once, and doesn’t start it again just for that', async () => {
  const w = await setUp()
  await w.request('POST', '/programs', body)
  await w.request('PUT', '/notes/agents', { agentIds: ['builder'] })
  const out: string[] = []
  const toolsFor = createTurnTools({
    ...{ db: w.db, secrets: w.secrets, clock: w.clock, programs: w.programs },
    leftOut: (id) => void out.push(id),
  })
  const turn = () => w.clock.until(toolsFor('builder', new AbortController().signal))
  expect(await turn()).toEqual([])
  expect(w.m.boxes).toEqual([])
  await w.approve()
  expect(await turn()).toMatchObject([{ serverId: 'notes', name: 'say' }])
  await w.clock.pass(LISTING_MAX_AGE_MS * 3)
  expect(w.m.living()).toEqual([])
  expect(await turn()).toHaveLength(1)
  expect(w.m.boxes).toHaveLength(1)
  expect(out).toEqual([])
  await w.end()
})

test('no answer, row or log line holds a value or the password', async () => {
  const w = await setUp()
  await w.ready()
  const tables = w.db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
  const rows = tables.flatMap(({ name }) =>
    w.db.sqlite
      .prepare(`SELECT * FROM "${String(name)}"`)
      .all()
      .map((row) => JSON.stringify(row)),
  )
  for (const text of [rows.join('\n'), w.answers.join('\n'), w.log.join('\n')]) {
    expect(text).not.toContain(VALUE)
    expect(text).not.toContain(PASSWORD)
  }
  await w.end()
})
