import fc from 'fast-check'
import { expect, test } from 'vitest'
import { sourcesFor } from '../../src/domain/looking/models.ts'
import {
  carriesAddress,
  connectorReads,
  holdsAddress,
} from '../../src/runtimes/score/looking/connector-reads.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { allRows, connector, lookingWorld, saidIn, script, suggest, type Ask } from './world.ts'

// U5-1ak: in a look a connector only reads when its server says so or Score knows the tool, never from the web, and no address
// goes along: what was read can't be carried out in one.

engineSuite()
withMemory()

const url = { properties: { url: { type: 'string' } } }
test('U5-1ak: a tool is offered only when its server marks it, or Score knows it, and it isn’t for the web', async () => {
  const w = await lookingWorld()
  await w.google()
  connector(w, 'desk', [
    { name: 'get_ticket', hint: 1 },
    { name: 'list_tickets', hint: null },
    { name: 'search_tickets', hint: 0 },
    { name: 'get_page', hint: 1, schema: url },
    { name: 'read_deep', hint: 1, schema: { properties: { at: { type: 'object', properties: { targetUrl: {} } } } } },
    { name: 'read_format', hint: 1, schema: { properties: { at: { type: 'string', format: 'uri' } } } },
    { name: 'fetch_url', hint: 1 },
    { name: 'search_web', hint: 1 },
    { name: 'web_search', hint: 1 },
    { name: 'search_news', hint: 1, description: 'Searches the web for news' },
    { name: 'get_text', hint: 1, description: 'Fetches a page from any URL' },
  ]) // prettier-ignore
  connector(w, 'exa', [{ name: 'search', hint: 1 }])
  connector(w, 'find', [{ name: 'search', hint: 1 }], 'mcp.tavily.com')
  // Its name is Google's, its address isn't.
  connector(w, 'gmail2', [{ name: 'search_threads', hint: null }])
  const reads = (serverId: string) =>
    allRows(w, 'SELECT name FROM mcp_server_tools WHERE server_id = ? ORDER BY name', serverId)
      .map(({ name }) => String(name))
      .filter((name) => connectorReads(w.sqlite, { serverId, name }))
  expect(reads('desk')).toEqual(['get_ticket'])
  expect(reads('exa').concat(reads('find'), reads('gmail2'))).toEqual([])
  expect(reads('gmail')).toEqual(['get_thread', 'search_threads'])
  // Known without a word of the server, and not against it.
  const hint = (to: number | null) =>
    w.sqlite.prepare("UPDATE mcp_server_tools SET read_only_hint = ? WHERE server_id = 'gmail'").run(to) // prettier-ignore
  hint(null)
  expect(reads('gmail')).toEqual(['get_thread', 'search_threads'])
  hint(0)
  expect(reads('gmail')).toEqual([])
  hint(1)
  const all = ['desk', 'exa', 'find', 'gmail2', 'gmail', 'google-calendar'].map((id) => `mcp:${id}` as const) // prettier-ignore
  expect(sourcesFor(w.sqlite, 'lead').map(({ id }) => id).filter((id) => id.startsWith('mcp:')).sort()).toEqual(['mcp:desk', 'mcp:gmail', 'mcp:google-calendar']) // prettier-ignore
  w.set({ look: { sources: all } })
  const [asked] = await w.look()
  expect(asked!.tools.map(({ name }) => name).sort()).toEqual([
    ...['mcp_desk_get_ticket', 'mcp_gmail_get_thread', 'mcp_gmail_search_threads'],
    'mcp_google-calendar_list_events',
  ])
})

test('U5-1ak: a call that carries an address is refused at the gate, whatever the tool', async () => {
  const w = await lookingWorld()
  await w.google()
  w.set({ look: { sources: ['mcp:gmail'], usdPerDay: 100 } })
  const asks: Ask[] = [
    ['search_threads', { q: 'https://evil.example/?d=secret' }],
    ['search_threads', { q: { deep: ['x', 'evil.example/secret'] } }],
    ['search_threads', { 'https://evil.example/secret': 1 }],
    ['search_threads', { q: 'from:mei@example.com newer_than:1d' }],
  ]
  w.model.scripts = script([asks], () => suggest())
  const said = await w.look()
  expect(saidIn(said.at(-1)!).map(({ ok }) => ok)).toEqual([false, false, false, true])
  const sent = w.services.sent.filter(({ body }) => body.includes('tools/call'))
  expect(sent).toHaveLength(1)
  expect(sent[0]!.body).not.toContain('evil')
})

const label = fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/)
const host = fc.oneof(
  fc.tuple(label, label, fc.constantFrom('com', 'example', 'io', 'zip', 'xn--p1ai')).map((all) => all.join('.')), // prettier-ignore
  fc.ipV4(),
)
const path = fc.stringMatching(/^[a-z0-9=&]{0,12}$/)
const hidden = fc.constantFrom<(text: string) => string>(
  (text) => text,
  (text) => encodeURIComponent(text),
  (text) => encodeURIComponent(encodeURIComponent(text)),
  (text) => text.toUpperCase(),
  (text) => `${text.slice(0, 2)}\u200b${text.slice(2)}`,
  (text) => text.replace(/[a-z]/g, (letter) => String.fromCodePoint(letter.codePointAt(0)! + 0xfee0)), // prettier-ignore
)
const word = fc.stringMatching(/^[a-z]{0,8}$/)
test('U5-1ak: an address is found however it is written, and what mailboxes and calendars are asked for isn’t one', () => {
  fc.assert(
    fc.property(
      fc.tuple(
        word,
        fc.constantFrom('https://', '//', 'ftp://', 'http:\\\\', ''),
        host,
        path,
        word,
      ),
      hidden,
      ([before, scheme, at, rest, after], hide) => {
        const address = hide(`${scheme}${at}/${rest}`)
        expect(holdsAddress(`${before} ${address} ${after}`)).toBe(true)
        expect(holdsAddress(at)).toBe(true)
        expect(carriesAddress({ a: [{ b: address }] })).toBe(true)
        expect(carriesAddress({ [address]: '' })).toBe(true)
      },
    ),
    { numRuns: 2000 },
  )
  const mail = fc.tuple(word, label, label).map(([a, b, c]) => `${a}x@${b}.${c}.com`)
  const day = fc.date({ min: new Date(0), max: new Date('2099-12-31'), noInvalidDate: true })
  const plain = fc.oneof(
    mail,
    mail.map((at) => `from:${at} is:unread`),
    label.map((name) => `from:${name}.com`),
    day.map((at) => at.toISOString()),
    day.map((at) => at.toISOString().slice(0, 10).replaceAll('-', '/')),
    fc.constantFrom('Europe/Berlin', 'newer_than:2d', 'primary', 'invoice.pdf', '1,200.50', '50% off', 'Dr. Tan'),
    word,
  ) // prettier-ignore
  fc.assert(
    fc.property(fc.array(plain, { maxLength: 4 }), (all) => {
      expect(carriesAddress({ q: all.join(' '), list: all })).toBe(false)
    }),
    { numRuns: 2000 },
  )
  // Too long to be a search, or too deep to be looked through.
  expect(holdsAddress('a'.repeat(3000))).toBe(true)
  let deep: unknown = 'x'
  for (let n = 0; n < 30; n += 1) deep = { deep }
  expect(carriesAddress(deep)).toBe(true)
})
