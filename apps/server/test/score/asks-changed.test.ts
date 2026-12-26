import { expect, test } from 'vitest'
import { listAndSave } from '../../src/domain/mcp-servers/listing.ts'
import { mcpServerRow } from '../../src/domain/mcp-servers/store.ts'
import { mcpToolsOf } from '../../src/domain/mcp-servers/tools.ts'
import { learnWay } from '../../src/domain/mcp-servers/ways.ts'
import type { SentThere } from '../../src/fake/connector-services.ts'
import { STATELESS_VERSION } from '../../src/net/mcp-elicit.ts'
import { all, asksWorld, ONCE, TOKEN, type AsksWorld } from './asks-helpers.ts'
import { AT, engineSuite } from './engine-helpers.ts'

// A tool that Gmail lists in another way than before, or in another way for a moment: what the person allowed stays only while it
// is the same tool, and nobody is said to have refused what they allowed (bugs R3-31aa to ad).
engineSuite()

const CHANGED = 'This tool changed. Look at the tools again.'
const methodOf = ({ body }: SentThere) => (JSON.parse(body) as { method: string }).method
const isNewer = ({ headers }: SentThere) => headers['mcp-protocol-version'] === STATELESS_VERSION
const knowsTheWay = (w: AsksWorld) =>
  learnWay(w.db, mcpServerRow(w.sqlite, 'gmail')!, { stateless: true }, AT)
const trash = (w: AsksWorld) =>
  mcpToolsOf(w.sqlite, 'gmail').find(({ name }) => name === 'trash_thread')!
const wants = (header?: string) => () => ({
  type: 'object',
  properties: { threadId: { type: 'string', ...(header && { 'x-mcp-header': header }) } },
})
/** Lists Gmail's tools; which way it was asked. */
async function relist(w: AsksWorld): Promise<string[]> {
  const row = mcpServerRow(w.sqlite, 'gmail')!
  const signIn = { authorization: `Bearer ${TOKEN}` }
  const target = { origin: row.origin, path: '/mcp/v1', local: false, signIn }
  const from = w.services.sent.length
  const deps = { db: w.db, net: w.services.net, now: () => AT }
  const { stored } = await listAndSave(deps, row, { target, secret: TOKEN, signedIn: false })
  expect(stored).toBe(true)
  return w.services.sent.slice(from).map(methodOf)
}
/** The newer way fails with this; greeted, Gmail lists the same tools without their marks. */
function fails(w: AsksWorld, status: number | null) {
  const marked = wants('Thread-Id')
  w.services.before = (sent) => {
    w.services.schemaOf = isNewer(sent) ? marked : wants()
    return status !== null && isNewer(sent) ? { status, body: 'no' } : undefined
  }
}
const GREETED = ['tools/list', 'initialize', 'notifications/initialized', 'tools/list']

test('one passing 404 of the listing takes no permission away; a second one in a row is believed', async () => {
  for (const status of [404, 500]) {
    const w = await asksWorld({ level: 'run' })
    knowsTheWay(w)
    fails(w, null)
    await relist(w)
    const before = trash(w)
    expect(before).toMatchObject({ level: 'run', changed: false })
    // Not in a row: there is a good answer between them.
    for (const now of [status, null, status]) {
      fails(w, now)
      expect(await relist(w)).toEqual(now === null ? ['tools/list'] : GREETED)
      expect(trash(w)).toEqual(before)
    }
    await relist(w)
    expect(trash(w)).toMatchObject({ level: 'ask', changed: true })
  }
})

test('a server that says it doesn’t know the way is believed at once, and so is any where nothing is listed yet', async () => {
  const w = await asksWorld({ level: 'run' })
  knowsTheWay(w)
  fails(w, 400)
  await relist(w)
  expect(trash(w)).toMatchObject({ level: 'ask', changed: true })
  const empty = await asksWorld()
  knowsTheWay(empty)
  empty.sqlite.prepare('DELETE FROM mcp_server_tools').run()
  fails(empty, 500)
  await relist(empty)
  expect(trash(empty)).toMatchObject({ level: 'ask', gone: false })
})

test('“Asks first”, set while the tools are read again, stops a call that ran by itself', async () => {
  const w = await asksWorld({ level: 'run' })
  knowsTheWay(w)
  w.services.before = (sent) => {
    if (methodOf(sent) === 'tools/list')
      w.sqlite.prepare("UPDATE mcp_server_tools SET level = 'ask'").run()
    if (methodOf(sent) !== 'tools/call') return undefined
    const { id } = JSON.parse(sent.body) as { id: number }
    const error = { code: -32020, message: 'Header mismatch' }
    return { status: 400, body: { jsonrpc: '2.0', id, error } }
  }
  await w.trash(1)
  expect(w.services.sent.filter(isNewer).map(methodOf)).toEqual(['tools/call', 'tools/list'])
  expect(w.results.get('r:1:1')).toMatchObject({ state: 'error', text: CHANGED })
})

test('a yes on a card whose tool changed meanwhile says that, for each call of the list', async () => {
  const w = await asksWorld()
  knowsTheWay(w)
  await w.find()
  const step = w.trash(1, 2, 3)
  const card = await w.card()
  w.services.schemaOf = wants('Other')
  await relist(w)
  await w.press('once', { ticked: [1, 2] })
  await step
  expect(card.list!.calls).toHaveLength(3)
  expect(w.gmail.trashed).toEqual([])
  expect(w.results.get('r:2:1')).toMatchObject({ state: 'error', text: CHANGED })
  expect(w.results.get('r:2:2')).toMatchObject({ state: 'error', text: CHANGED })
  expect(w.results.get('r:2:3')!.text).toMatch(/^The person left this one out/)
  const { calls } = w.asked()[0]!.list!
  expect(calls.map(({ note }) => note).slice(0, 2)).toEqual([CHANGED, CHANGED])
})

test('a no stays a no, whatever became of the tool', async () => {
  const w = await asksWorld()
  knowsTheWay(w)
  const step = w.trash(1)
  await w.card()
  w.services.schemaOf = wants('Other')
  await relist(w)
  await w.press('deny')
  await step
  expect(w.results.get('r:1:1')!.text).toBe("The person didn't allow this.")
})

test('the same on the card with Gmail’s own question: the person’s yes isn’t called a no', async () => {
  const w = await asksWorld({ level: 'run' })
  knowsTheWay(w)
  const step = w.trash(1)
  const card = await w.card()
  expect(card.list!.asks).toBe('server')
  // A change that no header shows, so that only the gate can see it.
  w.services.schemaOf = () => ({ ...wants('Thread-Id')(), description: 'Another tool' })
  await relist(w)
  await w.press('once', { answer: ONCE })
  await step
  expect(w.gmail.trashed).toEqual([])
  const { text } = w.results.get('r:1:1')!
  expect(text.startsWith(CHANGED)).toBe(true)
  expect(text).not.toContain('The person said no')
  expect(w.asked()[0]!.list!.calls[0]!.note).toBe(CHANGED)
})

test('a question that was answered for good ends with its tool, and the connector’s page says that the tool changed', async () => {
  for (const keeps of [true, false]) {
    const w = await asksWorld()
    knowsTheWay(w)
    await w.find()
    const step = w.trash(1)
    await w.press('once', { ticked: all(await w.card()) })
    await w.pressGmail(keeps)
    await step
    expect(w.answered()).toHaveLength(keeps ? 1 : 0)
    await relist(w)
    expect(trash(w).changed).toBe(false)
    w.services.schemaOf = wants('Other')
    await relist(w)
    expect(w.answered()).toEqual([])
    // Without a kept answer nothing ended: it asked before, and it asks now.
    expect(trash(w)).toMatchObject({ level: 'ask', changed: keeps })
    // It goes on saying so until the person looked.
    await relist(w)
    expect(trash(w).changed).toBe(keeps)
  }
})
