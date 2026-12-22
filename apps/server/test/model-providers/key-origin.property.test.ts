import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createProviderFor } from '../../src/domain/provider-factory.ts'
import { FakeProvider } from '../../src/runtimes/score/fake-provider.ts'
import { createProvider } from '../../src/runtimes/score/providers/create.ts'
import { anyKey } from '../helpers/made-up-keys.ts'
import { agent, body, PASSWORD, refusal, withProvider, world } from './model-providers-helpers.ts'

const address = fc.constantFrom(
  'https://a.example',
  'https://a.example/v2',
  'https://a.example:8443',
  'http://a.example',
  'https://b.example',
)
const step = fc.oneof(
  { weight: 3, arbitrary: fc.record({ do: fc.constant('address' as const), to: address }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('key' as const), key: anyKey }) },
  fc.record({ do: fc.constant('remove' as const) }),
)

test('a key goes only to the origin it was given for, whatever is changed in between (13 #16, R2-10b)', async () => {
  await fc.assert(
    fc.asyncProperty(
      address,
      fc.option(fc.record({ key: anyKey, origin: fc.option(address) })),
      fc.array(step, { minLength: 1, maxLength: 10 }),
      async (first, fromEnv, steps) => {
        const envOrigin = fromEnv?.origin ? new URL(fromEnv.origin).origin : null
        const env = {
          ...(fromEnv ? { SCORE_KEY_EXAMPLE: fromEnv.key } : {}),
          ...(envOrigin ? { SCORE_KEY_EXAMPLE_ORIGIN: envOrigin } : {}),
        }
        // Marked as local, so that http can be one of the addresses.
        const w = await withProvider({ env }, { baseUrl: first, local: true })
        const sent: { origin: string; key: string | null }[] = []
        const provider = createProviderFor({
          db: w.db,
          keys: w.keys,
          create: (row, deps) =>
            createProvider(row, {
              ...deps,
              fetch: async (input, init) => {
                sent.push({
                  origin: new URL(input instanceof Request ? input.url : String(input)).origin,
                  key: new Headers(init?.headers).get('authorization'),
                })
                return Response.json({ data: [] })
              },
            }),
        })
        let given: { key: string; origin: string } | null = null
        let at = first
        for (const next of steps) {
          if (next.do === 'address') {
            const moved = await w.request('PATCH', '/example', {
              baseUrl: next.to,
              password: PASSWORD,
            })
            if (fromEnv && next.to !== at)
              expect(refusal(moved)).toEqual([409, 'key_from_environment'])
            else {
              expect(moved.statusCode).toBe(200)
              if (new URL(next.to).origin !== new URL(at).origin) given = null
              at = next.to
            }
          } else {
            const done =
              next.do === 'key'
                ? await w.putKey(next.key)
                : await w.request('DELETE', '/example/key', { password: PASSWORD })
            expect(done.statusCode).toBe(fromEnv ? 409 : 200)
            if (!fromEnv)
              given = next.do === 'key' ? { key: next.key, origin: new URL(at).origin } : null
          }
          const { origin } = new URL(at)
          const right = fromEnv ? { key: fromEnv.key, origin: envOrigin } : given
          const expected = right?.origin === origin ? right.key : null
          expect(w.keys.keyFor(w.row()!) === expected).toBe(true)
          const shown = (await w.request('GET', '')).json().items[0]
          expect(shown.key?.last4 ?? null).toBe(expected?.slice(-4) ?? null)
          sent.length = 0
          await provider('example').listModels(new AbortController().signal)
          expect(sent.map((one) => one.origin)).toEqual([origin])
          expect(sent[0]!.key === `Bearer ${expected ?? 'local'}`).toBe(true)
        }
      },
    ),
    { numRuns: 40 },
  )
}, 60_000)

test('a key is stored only when every agent that could read it now was named (R2-10a)', async () => {
  const names = fc.subarray(['lead', 'builder', 'reviewer', 'designer', 'writer'])
  const w = await withProvider()
  await fc.assert(
    fc.asyncProperty(names, names, names, anyKey, async (hermes, codex, accepted, key) => {
      await w.request('DELETE', '/example/key', { password: PASSWORD })
      const others = codex.filter((id) => !hermes.includes(id))
      w.team.agents = [
        ...hermes.map((id) => agent(id)),
        ...others.map((id) => agent(id, 'codex')),
        agent('scribe', 'score'),
      ]
      const now = [...hermes, ...others].sort()
      const same = JSON.stringify([...accepted].sort()) === JSON.stringify(now)
      const answer = await w.putKey(key, { acceptReaders: accepted })
      expect(answer.statusCode).toBe(same ? 200 : 409)
      expect(w.row()?.keySealed === null).toBe(!same)
      expect((await w.putKey(key, { acceptReaders: now })).statusCode).toBe(200)
    }),
    { numRuns: 40 },
  )
}, 60_000)

test('the provider is built from the row of each call; a removed one stops the turn', async () => {
  const w = await world()
  const built: string[] = []
  const provider = createProviderFor({
    db: w.db,
    keys: w.keys,
    create: (row) => {
      built.push(row.baseUrl)
      return new FakeProvider()
    },
  })
  const removed = expect.objectContaining({ name: 'TurnError', code: 'provider_removed' })
  expect(() => provider('example')).toThrow(removed)
  await w.request('POST', '', body)
  provider('example')
  const moved = { baseUrl: 'https://b.example', password: PASSWORD }
  await w.request('PATCH', '/example', moved)
  provider('example')
  expect(built).toEqual(['https://models.example/v1', 'https://b.example'])
  await w.request('DELETE', '/example')
  expect(() => provider('example')).toThrow(removed)
})
