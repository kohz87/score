import type { McpServer } from '@score/contract'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { accessOf, refreshOf, signInSeals } from '../../src/domain/connector-sign-in/seals.ts'
import { memberRow, signInRow } from '../../src/domain/connector-sign-in/store.ts'
import { mcpServerRow } from '../../src/domain/mcp-servers/store.ts'
import { OPEN_SERVICE, TYPED_SERVICE } from '../../src/fake/connector-services.ts'
import { addressOf, CLIENT, MINUTE, PASSWORD, signInWorld } from './sign-in-helpers.ts'

// Whatever happens in whatever order, a connector holds one token that is its own, or none (docs/invariants/v2-runtime.md).

const URLS = [`https://${OPEN_SERVICE}/mcp`, `https://${TYPED_SERVICE}/mcp`]
type Step =
  | { do: 'start'; browser: 0 | 1 }
  | { do: 'return'; which: number; browser: 0 | 1; iss: boolean }
  | { do: 'wait'; minutes: number }
  | { do: 'use' | 'tick' | 'endThere' | 'signOut' | 'restart' | 'move' }
const browser = fc.constantFrom<0 | 1>(0, 0, 0, 1)
const steps = fc.array(
  fc.oneof(
    { weight: 3, arbitrary: fc.record({ do: fc.constant('start' as const), browser }) },
    {
      weight: 5,
      arbitrary: fc.record({
        ...{ do: fc.constant('return' as const), which: fc.nat({ max: 3 }), browser },
        iss: fc.constantFrom(true, true, true, false),
      }),
    },
    fc.record({ do: fc.constant('wait' as const), minutes: fc.constantFrom(1, 9, 11, 56, 61) }),
    fc.constantFrom<Step>(
      ...(['use', 'use', 'tick', 'endThere', 'signOut', 'restart', 'move'] as const).map(
        (name) => ({ do: name }),
      ),
    ),
  ) as fc.Arbitrary<Step>,
  { minLength: 3, maxLength: 14 },
)

it('any order of start, return, renewal, sign-out, move and restart leaves one token at its place, or none', async () => {
  const reached = new Set<string>()
  await fc.assert(
    fc.asyncProperty(steps, fc.boolean(), async (todo, rotates) => {
      const w = await signInWorld()
      w.services.rotates = rotates
      const other = await w.pair()
      const cookies: Record<string, string>[] = [{}, { cookie: other }]
      const seals = signInSeals(() => w.box)
      const everGiven = new Set<string>()
      await w.add()
      // The model: which starts may still come back, where the connector is, and whether somebody is signed in.
      let left: { address: string; browser: 0 | 1; until: number; live: boolean }[] = []
      let at = 0
      let state: 'none' | 'signed_in' | 'again' = 'none'
      const stop = () => (left = left.map((one) => ({ ...one, live: false })))

      for (const step of todo) {
        if (step.do === 'start') {
          const typed = at === 1 ? { clientId: CLIENT.clientId } : {}
          const address = addressOf(await w.start('tickets', typed, cookies[step.browser]))
          stop()
          const until = w.time.now + 10 * MINUTE
          left.unshift({ address, browser: step.browser, until, live: true })
        } else if (step.do === 'return' && left[step.which]) {
          const one = left[step.which]!
          const over = step.iss ? {} : { iss: 'https://elsewhere.example.com' }
          const answer = await w.back(one.address, over, cookies[step.browser])
          const works =
            one.live && one.until > w.time.now && one.browser === step.browser && step.iss
          expect(answer.statusCode === 200, answer.body).toBe(works)
          one.live = false
          if (works) state = 'signed_in'
          reached.add(works ? 'signed in' : 'turned away')
        } else if (step.do === 'wait') w.pass(step.minutes * MINUTE)
        else if (step.do === 'use') {
          const answer = await w.test()
          if (state === 'signed_in' && w.services.refresh.size + w.services.access.size > 0)
            expect(answer.statusCode, answer.body).toBe(200)
          else if (state === 'signed_in') state = 'again'
          if (state !== 'signed_in' && answer.statusCode === 200)
            // It only found out that a sign-in is wanted.
            expect(answer.json<McpServer>().signIn?.state).toBe('needed')
        } else if (step.do === 'tick') {
          const before = w.services.refresh.size
          await w.signIns.keys.tick()
          if (state === 'signed_in' && before === 0 && (await w.state()) === 'again')
            state = 'again'
        } else if (step.do === 'endThere') {
          w.services.refresh.clear()
          w.services.access.clear()
        } else if (step.do === 'signOut') {
          expect((await w.signOut()).statusCode).toBe(204)
          await w.signIns.flow.settled()
          stop()
          if (state === 'signed_in') expect(w.services.access.size).toBe(0)
          state = 'none'
        } else if (step.do === 'restart') {
          await w.signIns.stop()
          w.restart()
          stop()
        } else if (step.do === 'move') {
          at = 1 - at
          const moved = await w.request('PATCH', 'mcp-servers/tickets', {
            ...{ url: URLS[at], password: PASSWORD },
          })
          expect(moved.statusCode, moved.body).toBe(200)
          await w.signIns.flow.settled()
          stop()
          state = 'none'
        }
        for (const map of [w.services.access, w.services.refresh])
          for (const token of map.keys()) everGiven.add(token)

        // One token, sealed for this connector at this address, or none.
        const member = memberRow(w.db.sqlite, 'tickets')
        const row = member && signInRow(w.db.sqlite, member.signInId)
        const shown = await w.state()
        expect(shown === 'signed_in' || shown === 'again' ? shown : 'none').toBe(state)
        expect(member?.accessSealed != null).toBe(state === 'signed_in')
        if (member?.accessSealed) {
          const token = accessOf(seals, member, mcpServerRow(w.db.sqlite, 'tickets')!.url)
          expect(everGiven.has(token!)).toBe(true)
          expect(everGiven.has(refreshOf(seals, row!)!)).toBe(true)
        }
        reached.add(state)
      }
      // Each token went to the service that gave it, and nowhere else.
      const homes = new Map<string, Set<string>>()
      for (const { host, headers, body } of w.services.sent)
        for (const token of everGiven)
          if ((headers['authorization'] ?? '').includes(token) || body.includes(token))
            homes.set(token, (homes.get(token) ?? new Set()).add(host))
      for (const hosts of homes.values()) expect(hosts.size).toBe(1)
      expect(w.services.sent.filter(({ path }) => /made-up-(access|refresh)/.test(path))).toEqual(
        [],
      )
      // And none is in an answer, the log, an event or a table.
      const tables = w.db.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'")
        .all()
        .map(({ name }) => w.db.sqlite.prepare(`SELECT * FROM "${name as string}"`).all())
      const seen = [...w.answers, ...w.log, String(w.errors), JSON.stringify(tables)].join('\n')
      expect(w.log.length).toBeGreaterThan(0)
      for (const token of everGiven) expect(seen).not.toContain(token)
      expect(seen).not.toMatch(/code_verifier/)
      expect(w.errors).toEqual([])
    }),
    { numRuns: 60 },
  )
  // Not a property of nothing: the interesting ends were reached.
  expect([...reached].sort()).toEqual(['again', 'none', 'signed in', 'signed_in', 'turned away'])
}, 60_000)
