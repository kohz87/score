import fc from 'fast-check'
import { expect, test } from 'vitest'
import { redact } from '../../src/redact.ts'
import { shownCompletely } from '../../src/runtimes/score/tools/card.ts'
import { PASSWORD, withServer, type McpCall } from './mcp-servers-helpers.ts'

// What a person allows is a tool at one whole address (R3-12f). `mcp-servers.property.test.ts` has the same for the secret.

const ADDRESSES = [
  'https://tools.example/mcp',
  'https://tools.example/team-a',
  'https://tools.example/team-a/',
  'https://tools.example/',
  'https://other.example/mcp',
]
const act = fc.oneof(
  { weight: 3, arbitrary: fc.record({ do: fc.constant('move' as const), to: fc.constantFrom(...ADDRESSES) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('show' as const) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('run' as const) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('call' as const), which: fc.nat() }) },
) // prettier-ignore

test('a call and the yes for it reach only the whole address that was shown (R3-12f)', async () => {
  const seen = { asked: 0, granted: 0, profile: 0, elsewhere: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(act, { minLength: 6, maxLength: 20 }), async (acts) => {
      const w = await withServer()
      let at = ADDRESSES[0]!
      /** Calls of models that were shown the tool, each with the address of that moment. */
      const calls: { call: McpCall; shownAt: string }[] = [{ call: w.asked(), shownAt: at }]
      /** Every yes there ever was, as if nobody had ended one. */
      const yes = new Map<string, string>()
      for (const next of acts) {
        if (next.do === 'move') {
          const moved = { url: next.to, password: PASSWORD }
          expect((await w.request('PATCH', '/example', moved)).statusCode).toBe(200)
          at = next.to
        } else if (next.do === 'show') calls.push({ call: w.asked(), shownAt: at })
        else if (next.do === 'run') await w.level((await w.view()).tools[0]!, 'run')
        else {
          const { call, shownAt } = calls[next.which % calls.length]!
          const card = shownCompletely(call, redact, null)
          expect(card.ok && JSON.parse(card.text).address).toBe(shownAt)
          const decision = w.gate(call, { grants: [...yes.keys()] })
          expect(decision.do === 'error').toBe(shownAt !== at)
          if (decision.do === 'ask') {
            yes.set(decision.grantKey, shownAt)
            seen.asked += 1
          } else if (decision.do === 'run') {
            if (decision.by === 'grant') expect(yes.get(decision.grantKey!)).toBe(at)
            seen[decision.by === 'grant' ? 'granted' : 'profile'] += 1
          } else seen.elsewhere += 1
          // As if the gate had said yes a moment before the server moved.
          w.server.asked.length = 0
          await w.run(call)
          const reached = w.server.calls().map(({ host, path }) => `https://${host}${path}`)
          expect(reached).toEqual(shownAt === at ? [at] : [])
        }
      }
    }),
    { numRuns: 60 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5)
}, 60_000)

test('a query that an old row may hold is never sent, and is not on the card', async () => {
  const w = await withServer()
  w.db.sqlite.exec("UPDATE mcp_servers SET url = 'https://tools.example/mcp?key=made-up'")
  const call = w.asked()
  expect(call.address).toBe('https://tools.example/mcp')
  expect((await w.run(call)).state).toBe('ok')
  expect(w.server.calls()[0]!.path).toBe('/mcp')
})
