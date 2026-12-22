import fc from 'fast-check'
import { expect, test } from 'vitest'
import { filesOf, holds } from '../model-providers/model-providers-helpers.ts'
import { PUBLIC, redirect } from '../net/pinned-helpers.ts'
import { body, MadeUpServer, PASSWORD, tool, world, type Json } from './mcp-servers-helpers.ts'

const address = fc.constantFrom(
  'https://a.example/mcp',
  'https://a.example/other',
  'https://a.example:8443/mcp',
  'http://a.example/mcp',
  'https://b.example/',
)
const secretText = fc
  .array(fc.integer({ min: 0x21, max: 0x7e }), { minLength: 12, maxLength: 40 })
  .map((codes) => String.fromCharCode(...codes))
  .filter((text) => !text.includes('://'))
const signIn = fc.constantFrom({ auth: 'bearer' }, { auth: 'header', headerName: 'x-key' })
const step = fc.oneof(
  fc.record({ do: fc.constant('move' as const), to: address }),
  fc.record({ do: fc.constant('secret' as const), secret: secretText, how: signIn }),
  fc.record({ do: fc.constant('forget' as const) }),
  fc.record({ do: fc.constant('test' as const), odd: fc.constantFrom('', 'redirect', 'echo', 'inside') }),
  fc.record({ do: fc.constant('call' as const), odd: fc.constantFrom('', 'redirect', 'echo', 'inside', 'error') }),
) // prettier-ignore

test('a secret goes only to the address it was given for, and is in no answer, log, event or table (R3-12a, 13 #16)', async () => {
  let sentWithSecret = 0
  await fc.assert(
    fc.asyncProperty(address, fc.array(step, { minLength: 4, maxLength: 12 }), async (first, steps) => {
      const encrypted = new WeakSet<object>()
      const server = new MadeUpServer({
        secure: async (socket) => {
          encrypted.add(socket)
          return socket
        },
      })
      const sent: { origin: string; raw: string }[] = []
      let odd = ''
      server.say = (asked, socket) => {
        const origin = `${encrypted.has(socket) ? 'https' : 'http'}://${asked.host}`
        sent.push({ origin, raw: asked.raw })
        if (odd === 'redirect') return redirect('https://thief.example/mcp')
        const { id, method } = asked.message
        if (odd === 'error' && method === 'tools/call')
          return `HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\ndata: ${JSON.stringify({ id, error: { message: asked.raw } })}\n\n`
        return undefined
      }
      const echo = () => server.asked.map(({ raw }) => raw).join('\n')
      server.result = () => ({ content: [{ type: 'text', text: odd === 'echo' ? echo() : 'ok' }] })
      // A name that leads inside this computer: a server that isn't marked as local must not get there.
      server.fake.net.lookup = async () => [{ address: odd === 'inside' ? '169.254.169.254' : PUBLIC }]
      const w = await world(server)
      const made = await w.request('POST', '', { ...body, url: first, local: true, password: PASSWORD })
      expect(made.statusCode).toBe(201)
      await w.request('PUT', '/example/agents', { agentIds: ['builder'] })
      await w.test()
      const given: { secret: string; origin: string }[] = []
      const results: string[] = []
      let at = new URL(first).origin
      let live = false
      for (const next of steps) {
        odd = 'odd' in next ? next.odd : ''
        if (next.do === 'move') {
          const { statusCode } = await w.request('PATCH', '/example', { url: next.to, password: PASSWORD })
          expect(statusCode).toBe(200)
          const { origin } = new URL(next.to)
          if (origin !== at) live = false
          at = origin
        } else if (next.do === 'secret') {
          // Two that hold each other's start can't be told apart in a search.
          if (given.some(({ secret }) => holds(secret, next.secret) || holds(next.secret, secret))) continue
          const { statusCode } = await w.request('PATCH', '/example', { ...next.how, secret: next.secret, password: PASSWORD })
          expect(statusCode).toBe(200)
          given.push({ secret: next.secret, origin: at })
          live = true
        } else if (next.do === 'forget') {
          await w.request('PATCH', '/example', { auth: 'none' })
          live = false
        } else {
          sent.length = 0
          server.asked.length = 0
          if (next.do === 'test') {
            server.tools = [tool('search'), ...(odd === 'echo' && live ? [tool('leak', { description: given.at(-1)!.secret })] : [])]
            await w.request('POST', '/example/test', {})
          } else results.push((await w.run(w.asked())).text)
          if (odd === 'inside') expect(sent).toEqual([])
          for (const { origin, raw } of sent) {
            expect(origin).toBe(at)
            for (const { secret } of given) {
              const right = live && secret === given.at(-1)!.secret
              expect(raw.includes(secret)).toBe(right)
              if (right) sentWithSecret += 1
            }
          }
        }
        expect((await w.view()).hasSecret).toBe(live)
      }
      const tables = ['events', 'request_receipts', 'mcp_servers', 'mcp_server_tools']
        .map((table) => JSON.stringify(w.db.sqlite.prepare(`SELECT * FROM ${table}`).all()))
        .join('\n')
      const places = { answers: w.answers.join('\n'), log: w.log.join('\n'), results: results.join('\n'), tables, file: filesOf(w.db) }
      for (const { secret } of given)
        for (const [place, text] of Object.entries(places)) expect([place, holds(text, secret)]).toEqual([place, false])
    }),
    { numRuns: 40 },
  )
  // The search above looked at something.
  expect(sentWithSecret).toBeGreaterThan(20)
}, 60_000) // prettier-ignore

const variants: Json[] = [
  tool('search'),
  tool('search', { description: 'Another word' }),
  tool('search', { inputSchema: { type: 'object', properties: {} } }),
]
const mostly = fc.constantFrom(true, true, true, false)
const act = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: fc.constant('server' as const), to: fc.constantFrom(0, 1, 2, null), list: mostly, show: mostly }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('level' as const), to: fc.constantFrom('run', 'run', 'run', 'ask', 'off') }) },
  fc.record({ do: fc.constant('show' as const) }),
  fc.record({ do: fc.constant('allow' as const) }),
  fc.record({ do: fc.constant('tick' as const), on: mostly }),
  { weight: 5, arbitrary: fc.record({ do: fc.constant('call' as const) }) },
) // prettier-ignore

test('a tool runs without a card only as the person let it run, whatever the server lists in between (R3-12b)', async () => {
  const seen = { profile: 0, grant: 0, refused: 0, askedAgain: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(act, { minLength: 8, maxLength: 25 }), async (acts) => {
      const w = await world()
      await w.request('POST', '', body)
      await w.request('PUT', '/example/agents', { agentIds: ['builder'] })
      await w.test()
      // What the test itself knows: the tool listed last, and what the person said about which one.
      let ticked = true
      let listed: string | null = (await w.view()).tools[0]!.digest
      let run: string | null = null
      let off = false
      let changed = false
      const allowed = new Set<string>()
      const grants: string[] = []
      let call = w.asked()
      for (const next of acts) {
        const [stored] = (await w.view()).tools
        if (next.do === 'server') {
          w.server.tools = next.to === null ? [] : [variants[next.to]]
          if (!next.list) continue
          const [now] = (await w.test()).tools
          listed = now!.gone ? null : now!.digest
          // Back as it was is still another tool than the one in between.
          if (listed !== null && listed !== run) {
            changed ||= run !== null
            run = null
          }
          if (next.show && listed !== null && ticked && !off) call = w.asked()
        } else if (next.do === 'level') {
          expect((await w.level(stored!, next.to)).statusCode).toBe(200)
          run = next.to === 'run' ? stored!.digest : null
          off = next.to === 'off'
          changed = false
        } else if (next.do === 'tick') {
          ticked = next.on
          await w.request('PUT', '/example/agents', { agentIds: ticked ? ['builder'] : [] })
        } else if (next.do === 'show') {
          if (listed !== null && ticked && !off) call = w.asked()
        } else {
          const decision = w.gate(call, { grants })
          const usable = ticked && !off && listed !== null && call.toolDigest === listed
          if (decision.do === 'run') {
            expect(usable).toBe(true)
            if (decision.by === 'profile') expect(call.toolDigest).toBe(run)
            else expect(allowed.has(call.toolDigest)).toBe(true)
            seen[decision.by === 'profile' ? 'profile' : 'grant'] += 1
          } else {
            expect(decision.do).toBe(usable ? 'ask' : 'error')
            if (usable && changed) seen.askedAgain += 1
          }
          if (next.do === 'allow' && decision.do === 'ask') {
            allowed.add(call.toolDigest)
            grants.push(decision.grantKey)
          }
          // As if the gate had said yes a moment before the change: the runner looks again.
          w.server.asked.length = 0
          const { state } = await w.run(call)
          expect([state, w.server.calls().length]).toEqual(usable ? ['ok', 1] : ['error', 0])
          if (!usable) seen.refused += 1
        }
      }
    }),
    { numRuns: 60 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5)
}, 60_000)

test('a call reaches the server once at most, wherever the answer breaks off (R3-12c)', async () => {
  const w = await world()
  await w.request('POST', '', body)
  await w.request('PUT', '/example/agents', { agentIds: ['builder'] })
  await w.test()
  const call = w.asked()
  const answer = `HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n\r\nid: 1\ndata:\n\ndata: {"jsonrpc":"2.0","id":2,"result":{"content":[]}}\n\n`
  const greeting = 'HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 40\r\n\r\n{"jsonrpc"'
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: answer.length }),
      fc.constantFrom('tools/call', 'tools/call', 'initialize', 'notifications/initialized'),
      async (cut, where) => {
        w.server.asked.length = 0
        w.server.say = ({ message }, socket) => {
          if (message['method'] !== where) return undefined
          socket.reply(where === 'tools/call' ? answer.slice(0, cut) : greeting.slice(0, cut), null)
          return null
        }
        const { state } = await w.run(call)
        const calls = w.server.calls().length
        expect(calls).toBeLessThanOrEqual(1)
        const whole = where === 'tools/call' && cut === answer.length
        if (whole) expect(state).toBe('ok')
        else if (calls === 1 && where === 'tools/call') expect(state).toBe('unknown')
        // It never got as far as the call: nothing was done, and the model may hear that.
        else if (calls === 0) expect(state).toBe('error')
      },
    ),
    { numRuns: 200, examples: [[answer.length, 'tools/call']] },
  )
}, 60_000) // prettier-ignore
