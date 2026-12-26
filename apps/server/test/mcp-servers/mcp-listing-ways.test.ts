import { expect, test } from 'vitest'
import { learnWay } from '../../src/domain/mcp-servers/ways.ts'
import { STATELESS_VERSION } from '../../src/net/mcp-elicit.ts'
import { page } from '../net/pinned-helpers.ts'
import { MadeUpServer, tool, withServer, type Asked } from './mcp-servers-helpers.ts'

// How a server is asked for its tools, with a greeting or without (bugs R3-31y, z).

const isNewer = ({ headers }: Asked) => headers['mcp-protocol-version'] === STATELESS_VERSION
const FORBIDDEN = tool('limit', {
  inputSchema: { type: 'object', properties: { n: { type: 'number', 'x-mcp-header': 'N' } } },
})

test('a mark that isn’t allowed counts only for a server that is called without a greeting', async () => {
  const server = new MadeUpServer()
  server.tools = [tool('search'), FORBIDDEN]
  const w = await withServer({}, server)
  const names = async () =>
    (await w.view()).tools.filter(({ gone }) => !gone).map(({ name }) => name)
  expect(await names()).toEqual(['limit', 'search'])
  expect((await w.run(w.asked('limit', { n: 1 }))).state).toBe('ok')
  learnWay(w.db, w.row()!, { stateless: true }, new Date().toISOString())
  await w.test()
  expect(await names()).toEqual(['search'])
})

/** Knows the newer way, and answers it with `status`; `greets`: what it says to a greeting. */
async function refusing(status: number, greets = 200) {
  const server = new MadeUpServer()
  const w = await withServer({}, server)
  learnWay(w.db, w.row()!, { stateless: true }, new Date().toISOString())
  server.say = (asked) => {
    if (isNewer(asked)) return page('no', 'text/plain', `${status} No`)
    if (greets === 200) return undefined
    return asked.message['method'] === 'initialize'
      ? page('no', 'text/plain', `${greets} No`)
      : undefined
  }
  return w
}

test.each([400, 403, 404, 405, 500, 501, 503])(
  'a listing without a greeting that is refused with %i is tried with one',
  async (status) => {
    const w = await refusing(status)
    const { tools } = await w.test()
    expect(tools.map(({ name, gone }) => [name, gone])).toEqual([['search', false]])
    expect(w.server.methods().slice(0, 2)).toEqual(['tools/list', 'initialize'])
  },
)

test.each([401, 429])('not after %i: a greeting changes nothing about that', async (status) => {
  const w = await refusing(status)
  expect((await w.request('POST', '/example/test', {})).statusCode).not.toBe(200)
  expect(w.server.methods()).toEqual(['tools/list'])
})

test('a server that takes no greeting either is still an MCP server: the first refusal is what is said', async () => {
  const w = await refusing(500, 400)
  const said = (await w.request('POST', '/example/test', {})).body
  expect(said).toContain('couldn')
  expect(said).not.toContain('This isn')
})
