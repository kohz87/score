import fc from 'fast-check'
import { expect, test } from 'vitest'
import { MadeUpServer, PASSWORD, refusal, tool, withServer } from './mcp-servers-helpers.ts'

// RT.U3-16 (a): the chosen tools of a server are set to "run" in one step, with the password once.

const NAMES = ['read_page', 'search', 'a/b', 'delete_all']
const five = async () => {
  const server = new MadeUpServer()
  server.tools = NAMES.map((name) => tool(name, { annotations: { readOnlyHint: true } }))
  return withServer({}, server)
}
type World = Awaited<ReturnType<typeof five>>
const levels = async (w: World) =>
  Object.fromEntries((await w.view()).tools.map(({ name, level }) => [name, level]))
const put = (w: World, tools: object[], password: string | undefined = PASSWORD) =>
  w.request('PUT', '/example/tools', { tools, password })

test('exactly the named tools run; the server’s word “read only” sets nothing by itself', async () => {
  const w = await five()
  const { tools } = await w.view()
  expect(tools.map(({ level }) => level)).toEqual(NAMES.map(() => 'ask'))
  const chosen = tools.filter(({ name }) => name === 'search' || name === 'a/b')
  const done = await put(
    w,
    chosen.map(({ name, digest }) => ({ name, digest })),
  )
  expect(done.statusCode, done.body).toBe(200)
  expect(done.json()).toEqual(await w.view())
  expect(await levels(w)).toEqual({ ...Object.fromEntries(NAMES.map((n) => [n, 'ask'])), search: 'run', 'a/b': 'run' }) // prettier-ignore
})

test('all of them or none, whichever is wrong, and never without the right password', async () => {
  const w = await five()
  const { tools } = await w.view()
  await fc.assert(
    fc.asyncProperty(
      fc.subarray([...tools], { minLength: 1 }),
      fc.constantFrom('digest', 'unknown', 'password', 'none', 'no password'),
      async (some, wrong) => {
        w.db.sqlite.exec("UPDATE mcp_server_tools SET level = 'ask'")
        const list = some.map(({ name, digest }) => ({ name, digest }))
        if (wrong === 'digest') list[list.length - 1]!.digest = 'b'.repeat(64)
        if (wrong === 'unknown') list.push({ name: 'nothing', digest: 'b'.repeat(64) })
        const answer =
          wrong === 'no password'
            ? await w.request('PUT', '/example/tools', { tools: list })
            : await put(w, list, wrong === 'password' ? 'made-up wrong' : PASSWORD)
        const now = await levels(w)
        const run = NAMES.filter((name) => now[name] === 'run')
        expect(run.sort()).toEqual(wrong === 'none' ? some.map(({ name }) => name).sort() : [])
        expect(answer.statusCode).toBe(
          { digest: 409, unknown: 409, password: 403, none: 200, 'no password': 400 }[wrong],
        )
      },
    ),
    { numRuns: 40 },
  )
})

test('a tool that changes while the password is checked sets none of them', async () => {
  const w = await five()
  const { tools } = await w.view()
  w.during.password = () =>
    void w.db.sqlite
      .prepare("UPDATE mcp_server_tools SET digest = ? WHERE name = 'search'")
      .run('b'.repeat(64))
  const answer = await put(
    w,
    tools.map(({ name, digest }) => ({ name, digest })),
  )
  expect(refusal(answer)).toEqual([409, 'conflict'])
  expect(answer.json().error.details).toEqual(await w.view())
  expect(Object.values(await levels(w))).toEqual(NAMES.map(() => 'ask'))
})
