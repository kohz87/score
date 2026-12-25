import fc from 'fast-check'
import { expect, it, test } from 'vitest'
import {
  mcpLevel,
  mcpToolsFor,
  mcpToolsOf,
  saveMcpTools,
  usableTools,
} from '../../src/domain/mcp-servers/tools.ts'
import { mcpAddress, setMcpAgents } from '../../src/domain/mcp-servers/store.ts'
import { isHeldBack, sendsMail } from '../../src/domain/connector-sign-in/google.ts'
import { sameSite } from '../../src/net/same-site.ts'
import { addressOf, CLIENT, signInWorld } from './sign-in-helpers.ts'

// What Score reads off a name: a tool that sends mail, and two hosts of one owner (findings 3 and 4 of the review of RT.R3-10).

const words = fc.constantFrom('mail', 'draft', 'message', 'thread', 'to', 'all', 'Gmail', 'v2')
const spelled = (parts: string[], how: number) =>
  how === 0 ? parts.join('_')
  : how === 1 ? parts.join('-')
  : how === 2 ? parts.map((part, i) => (i ? part[0]!.toUpperCase() + part.slice(1) : part)).join('')
  : how === 3 ? parts.join('.')
  : parts.join('_').toUpperCase() // prettier-ignore

test('property: a verb of sending is found wherever it stands and however the name is spelled', () => {
  const verb = fc.constantFrom('send', 'sends', 'sending', 'resend', 'autosend', 'reply', 'replies', 'replying', 'forward', 'fwd', 'sendmail') // prettier-ignore
  fc.assert(
    fc.property(fc.array(words, { maxLength: 3 }), verb, fc.array(words, { maxLength: 3 }), fc.nat(4), (a, one, b, how) => {
      expect(sendsMail(spelled([...a, one, ...b], how))).toBe(true)
    }),
  ) // prettier-ignore
})
test('the tools an agent keeps', () => {
  const kept = ['search_threads', 'get_thread', 'create_draft', 'list_senders', 'get_sender', 'list_labels', 'create_event', 'respond_to_event', 'markAsSent'] // prettier-ignore
  expect(kept.filter(sendsMail)).toEqual([])
  expect(isHeldBack('https://gmailmcp.googleapis.com/mcp/v1', 'send_message')).toBe(true)
  expect(isHeldBack('https://service.example.com/mcp', 'send_message')).toBe(false)
})

it('no such tool of Google’s is listed, shown to an agent or let through, also one that was stored before', async () => {
  const w = await signInWorld()
  await w.back(addressOf(await w.google(['gmail.read', 'gmail.drafts'], CLIENT)))
  const { sqlite } = w.db
  const names = (await w.view('gmail'))!.tools.map(({ name }) => name)
  expect(names).toEqual(['create_draft', 'get_thread', 'search_threads', 'trash_thread'])
  const inputSchema = { type: 'object' }
  const stored = usableTools([{ name: 'sendDraft', inputSchema }, { name: 'get_thread', inputSchema }], null) // prettier-ignore
  saveMcpTools(sqlite, 'gmail', stored, new Date(w.time.now).toISOString())
  setMcpAgents(sqlite, 'gmail', ['builder'], new Date(w.time.now).toISOString())
  sqlite.prepare("UPDATE mcp_server_tools SET level = 'run'").run()
  expect(mcpToolsFor(sqlite, 'builder').map(({ name }) => name)).toEqual(['get_thread'])
  const address = mcpAddress('https://gmailmcp.googleapis.com/mcp/v1self')
  const levels = mcpToolsOf(sqlite, 'gmail')
    .filter(({ gone }) => !gone)
    .map(({ name, digest }) => [
      name,
      mcpLevel(sqlite, 'builder', { serverId: 'gmail', name, address, toolDigest: digest }),
    ])
  expect(levels).toEqual([['get_thread', 'run'], ['sendDraft', 'off']]) // prettier-ignore
})

const label = fc.stringMatching(/^[a-z][a-z0-9]{3,8}$/)
test('property: names under one registered name go together, and two registered names never do', () => {
  const end = fc.constantFrom('com', 'net', 'dev', 'co.uk', 'com.au', 'github.io', 'vercel.app')
  fc.assert(
    fc.property(label, label, label, label, end, (a, b, one, two, under) => {
      const anybodys = under === 'github.io' || under === 'vercel.app'
      expect(sameSite(`${a}.${one}.${under}`, `${b}.${one}.${under}`)).toBe(!anybodys || a === b)
      expect(sameSite(`${one}.${under}`, `${b}.${one}.${under}`)).toBe(!anybodys)
      expect(sameSite(`${a}.${one}.${under}`, `${a}.${two}.${under}`)).toBe(one === two)
    }),
  )
})
test.each([
  ['github.com', 'api.github.com', true],
  ['user.github.io', 'github.io', false],
  ['example.co.uk', 'other.co.uk', false],
  ['co.uk', 'other.co.uk', false],
  ['127.0.0.1', '127.0.0.1', true],
  ['10.0.0.1', '10.0.0.2', false],
  ['1.0.0.1', '9.0.0.1', false],
  ['[::1]', '[::2]', false],
  ['localhost', 'nas', false],
  ['example.com', 'example.com.evil.net', false],
  ['example.com', 'badexample.com', false],
])('%s and %s: %s', (a, b, together) => {
  expect([sameSite(a, b), sameSite(b, a)]).toEqual([together, together])
})
