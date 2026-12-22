import fc from 'fast-check'
import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'
import { EnvironmentKeys, providerKeys } from '../../src/auth/provider-keys.ts'
import { sealer } from '../../src/auth/sealing.ts'
import { insertProvider, setSealedKey } from '../../src/domain/model-providers.ts'
import { ModelError } from '../../src/runtimes/score/types.ts'
import { anyKey, shapedKey } from '../helpers/made-up-keys.ts'
import { database } from '../prices/prices-helpers.ts'
import {
  body,
  filesOf,
  holds,
  quickPassword,
  refusal,
  withProvider,
  world,
  type Method,
} from './model-providers-helpers.ts'

const NOW = '2026-12-23T10:00:00.000Z'
const key = fc.oneof(anyKey, shapedKey)
type Call = [Method, string, unknown?]

test('no answer, log line, event, receipt or byte of the database holds a key (13 #15, routes)', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.record({ stored: key, environment: key, added: key, refused: key }),
      fc.constantFrom('neither', 'password', 'label', 'address'),
      fc.array(fc.nat(), { minLength: 25, maxLength: 25 }),
      async (all, also, order) => {
        // Two keys that hold each other's start can't be told apart in a search.
        const list = Object.values(all)
        fc.pre(list.every((one) => list.filter((other) => holds(other, one)).length === 1))
        // Quotes and other signs would be spelled differently in an address.
        const inAddress = also === 'address' && /^[\w-]+$/.test(all.environment)
        const password = also === 'password' ? all.added : 'made-up password'
        const db = database()
        const box = sealer(randomBytes(32))
        const origin = 'https://models.example'
        const row = { ...body, kind: 'openai' as const, pricing: 'none' as const, baseUrl: origin }
        for (const id of ['stored', 'environment', 'example']) {
          const texts = {
            ...(id === 'environment' && also === 'label' ? { label: all.environment } : {}),
            ...(id === 'environment' && inAddress
              ? { baseUrl: `${origin}/${all.environment}` }
              : {}),
          }
          insertProvider(db.sqlite, { ...row, id, ...texts }, NOW)
        }
        const earlier = providerKeys({ sealer: () => box, environment: new EnvironmentKeys() })
        setSealedKey(
          db.sqlite,
          'stored',
          origin,
          earlier.seal({ id: 'stored', origin }, all.stored),
          NOW,
        )
        // Before the first request: what the person had typed into a name or an address themselves is not the routes' doing.
        const typed = holds(filesOf(db), all.environment)

        let turn = 0
        const w = await world({
          db,
          seal: () => box,
          env: { SCORE_KEY_ENVIRONMENT: all.environment, SCORE_KEY_ENVIRONMENT_ORIGIN: origin },
          security: quickPassword(password),
          provider: () => ({
            stream: () => {
              throw new Error('not used')
            },
            listModels: async () => {
              if (turn++ % 2) throw new ModelError('auth')
              return [{ model: 'm', label: `for ${all.stored}`, contextTokens: null }]
            },
          }),
        })
        const put = (over: object): Call => [
          'PUT',
          '/example/key',
          { key: all.refused, password, acceptReaders: ['lead'], ...over },
        ]
        // Whole keys: half of one can't be known. One too long for a name is refused for that.
        const known = [all.stored, all.environment]
        const calls: Call[] = [
          ['GET', ''],
          ['GET', '/key-readers'],
          ['GET', '/stored/models'],
          ['GET', '/stored/models'],
          put({ key: all.added }),
          put({ key: all.added }),
          put({ password: 'made-up wrong' }),
          put({ acceptReaders: [] }),
          put({ key: ` ${all.refused}` }),
          put({ more: all.refused }),
          put({ key: [all.refused] }),
          ['PUT', '/example/key', `{"key":${JSON.stringify(all.refused)}`],
          ['PUT', '/nobody/key', { key: all.refused, password, acceptReaders: ['lead'] }],
          ['PUT', '/environment/key', { key: all.refused, password, acceptReaders: ['lead'] }],
          ['PATCH', '/stored', { label: 'Renamed' }],
          ['PATCH', '/stored', { baseUrl: `${origin}/v2`, password }],
          ['PATCH', '/example', { local: true, password: all.refused }],
          ['DELETE', '/example/key', { password: all.refused }],
          ...known.flatMap((one, n): Call[] => [
            ['PATCH', '/example', { label: `my ${one}` }],
            ['POST', '', { ...body, id: `new-${n}`, label: one }],
          ]),
          ['DELETE', '/stored/key', { password }],
        ]
        const shuffled = calls
          .map((call, n) => ({ call, at: order[n]! }))
          .sort((a, b) => a.at - b.at)
          .map(({ call }) => call)
        for (const [n, [method, url, payload]] of shuffled.entries()) {
          const headers = { 'idempotency-key': `call-${n}`, 'content-type': 'application/json' }
          const response = await w.request(
            method,
            url,
            payload,
            payload === undefined ? {} : headers,
          )
          expect([method, url, response.statusCode < 500 || response.statusCode === 502]).toEqual([
            method,
            url,
            true,
          ])
        }

        const said = w.answers.join('\n')
        const logged = w.log.join('\n')
        const kept = filesOf(db)
        const rows = ['events', 'request_receipts', 'model_providers']
          .map((table) => JSON.stringify(db.sqlite.prepare(`SELECT * FROM ${table}`).all()))
          .join('\n')
        for (const [name, one] of Object.entries(all)) {
          expect([name, 'answers', holds(said, one)]).toEqual([name, 'answers', false])
          expect([name, 'log', holds(logged, one)]).toEqual([name, 'log', false])
          if (name === 'environment' && typed) continue
          expect([name, 'database', holds(kept, one) || holds(rows, one)]).toEqual([
            name,
            'database',
            false,
          ])
        }
      },
    ),
    { numRuns: 25 },
  )
}, 60_000)

test('text that is already a provider’s name or address is never taken as a key', async () => {
  const label = 'made-up-company-models'
  const { putKey, row } = await withProvider({}, { label })
  for (const text of [label, 'https://models.example', 'models.example/v1'])
    expect(refusal(await putKey(text))).toEqual([422, 'bad_request'])
  expect(row()?.keySealed).toBeNull()
})

test('the search would find a key, in the file too', async () => {
  const found = 'made-up-key-in-a-name'
  const { db, answers } = await withProvider({}, { label: found })
  expect([holds(filesOf(db), found), holds(answers.join(''), found)]).toEqual([true, true])
})
