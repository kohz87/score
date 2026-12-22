import fc from 'fast-check'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { expect, test } from 'vitest'
import { EnvironmentKeys, providerKeys, takeEnvironmentKeys } from '../../src/auth/provider-keys.ts'
import { loadSealingKey, sealer } from '../../src/auth/sealing.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { redact } from '../../src/redact.ts'
import { anyKey } from '../helpers/made-up-keys.ts'

// A failed assertion must not print a key, not even a made-up one: whole keys are compared to true or false.
const id = fc.constantFrom('openai', 'my-server', 'my', 'server', 'origin', 'a-origin-b', 'x2')
const origin = fc.constantFrom(
  'https://a.example',
  'https://b.example',
  'https://a.example:8443',
  'http://a.example',
)
const box = sealer(randomBytes(32))
const envName = (provider: string) => `SCORE_KEY_${provider.toUpperCase().replaceAll('-', '_')}`

test('a stored key opens only for the provider and address it was given for (13 #16)', () => {
  const keys = providerKeys({ sealer: () => box, environment: new EnvironmentKeys() })
  fc.assert(
    fc.property(id, origin, anyKey, id, origin, (provider, address, key, otherId, otherOrigin) => {
      const { sealed, last4 } = keys.seal({ id: provider, origin: address }, key)
      expect(last4 === key.slice(-4) && !sealed.includes(key)).toBe(true)
      const row = { id: otherId, origin: otherOrigin, keySealed: sealed }
      const same = otherId === provider && otherOrigin === address
      expect(keys.keyFor(row) === (same ? key : null)).toBe(true)
      expect(keys.describe(row)).toEqual(
        same
          ? { key: { source: 'stored', last4 }, problem: null }
          : { key: null, problem: 'unreadable' },
      )
    }),
    { numRuns: 200 },
  )
})

test('through any changes of address a key serves only its own; an environment key hides the stored one (13 #16)', () => {
  const step = fc.oneof(
    fc.record({ do: fc.constant('address' as const), origin }),
    fc.record({ do: fc.constant('key' as const), key: anyKey }),
    fc.record({ do: fc.constant('remove' as const) }),
  )
  fc.assert(
    fc.property(
      id,
      origin,
      fc.option(fc.record({ key: anyKey, origin: fc.option(origin) })),
      fc.array(step, { maxLength: 8 }),
      (provider, first, fromEnv, steps) => {
        const env: NodeJS.ProcessEnv = {}
        if (fromEnv) env[envName(provider)] = fromEnv.key
        if (fromEnv?.origin) env[`${envName(provider)}_ORIGIN`] = fromEnv.origin
        const keys = providerKeys({ sealer: () => box, environment: takeEnvironmentKeys(env) })
        const row = { id: provider, origin: first, keySealed: null as string | null }
        let given: { key: string; origin: string } | null = null
        for (const next of steps) {
          // The sealed value is kept on purpose when the address changes: even then it must not open.
          if (next.do === 'address') row.origin = next.origin
          else if (next.do === 'remove') row.keySealed = given = null
          else {
            row.keySealed = keys.seal(row, next.key).sealed
            given = { key: next.key, origin: row.origin }
          }
          const right = fromEnv ?? given
          const expected = right && right.origin === row.origin ? right.key : null
          expect(keys.keyFor(row) === expected).toBe(true)
          const said = keys.describe(row)
          expect((said.key === null) === (expected === null)).toBe(true)
          expect(said.key === null || said.problem === null).toBe(true)
          if (fromEnv && expected === null)
            expect(said.problem).toBe(fromEnv.origin ? 'env_other_origin' : 'env_no_origin')
          expect(keys.hasEnvironmentKey(provider)).toBe(fromEnv !== null)
        }
      },
    ),
    { numRuns: 200 },
  )
})

test('every SCORE_KEY_ name leaves the environment, everything else stays, and nothing prints a key', () => {
  fc.assert(
    fc.property(anyKey, origin, (key, address) => {
      const env: NodeJS.ProcessEnv = {
        SCORE_KEY_MY_SERVER: key,
        SCORE_KEY_MY_SERVER_ORIGIN: address,
        SCORE_KEY_EMPTY: '',
        SCORE_KEY_LONELY_ORIGIN: address,
        SCORE_PORT: '1',
        PATH: '/bin',
      }
      const found = takeEnvironmentKeys(env)
      expect(Object.keys(env)).toEqual(['SCORE_PORT', 'PATH'])
      const keys = providerKeys({ sealer: () => box, environment: found })
      expect(keys.hasEnvironmentKey('my-server')).toBe(true)
      expect(keys.hasEnvironmentKey('empty') || keys.hasEnvironmentKey('lonely')).toBe(false)
      const shown = [found, keys].flatMap((value) => [
        inspect(value, { depth: 9, showHidden: true }),
        JSON.stringify(value),
      ])
      expect(shown.some((text) => text.includes(key))).toBe(false)
      expect(redact(`a ${key} b`).includes(key) || redactKeys(`a ${key} b`).includes(key)).toBe(
        false,
      )
    }),
    { numRuns: 60 },
  )
})

test('a stored key is known to the redactor once it was opened, before anyone uses it', () => {
  const key = `Zz9${randomBytes(24).toString('hex')}`
  const row = { id: 'openai', origin: 'https://a.example' }
  const keySealed = box.seal(key, 'provider-key:v1:openai:https://a.example')
  expect(redactKeys(key) === key).toBe(true)
  providerKeys({ sealer: () => box, environment: new EnvironmentKeys() }).describe({
    ...row,
    keySealed,
  })
  expect(redactKeys(key)).toBe('[redacted]')
})

test('a broken sealing.key: the stored key is unreadable, no other key is used, and a repaired file counts at once', () => {
  const home = mkdtempSync(join(tmpdir(), 'score-provider-keys-'))
  const row = { id: 'openai', origin: 'https://a.example' }
  const key = randomBytes(24).toString('hex')
  let broken = false
  const start = () =>
    providerKeys({
      sealer: () => sealer(loadSealingKey(broken ? join(home, 'broken') : home)),
      environment: takeEnvironmentKeys({
        SCORE_KEY_OTHER: key,
        SCORE_KEY_OTHER_ORIGIN: row.origin,
      }),
    })
  const { sealed } = start().seal(row, key)
  loadSealingKey(join(home, 'broken'))
  writeFileSync(join(home, 'broken/sealing.key'), 'not a key')
  broken = true
  const keys = start()
  const stored = { ...row, keySealed: sealed }
  expect(keys.keyFor(stored)).toBeNull()
  expect(keys.describe(stored)).toEqual({ key: null, problem: 'unreadable' })
  expect(() => keys.seal(row, key)).toThrow('The sealing key has an invalid format')
  broken = false
  expect(keys.keyFor(stored) === key).toBe(true)
})

test('a key of the wrong length or with other characters is refused without repeating it; from the environment it is unreadable', () => {
  const bad = fc.oneof(
    fc.stringMatching(/^[a-z0-9]{1,15}$/),
    fc.constant('k'.repeat(513)),
    fc.tuple(anyKey, fc.constantFrom(' ', '\n', 'é', '\0')).map(([key, c]) => key + c),
  )
  fc.assert(
    fc.property(bad, (key) => {
      const row = { id: 'x2', origin: 'https://a.example', keySealed: null }
      const plain = providerKeys({ sealer: () => box, environment: new EnvironmentKeys() })
      let said = ''
      try {
        plain.seal(row, key)
      } catch (error) {
        said = String(error)
      }
      expect(said).toBe('Error: A key has 16 to 512 visible ASCII characters')
      const environment = takeEnvironmentKeys({
        SCORE_KEY_X2: key,
        SCORE_KEY_X2_ORIGIN: row.origin,
      })
      const keys = providerKeys({ sealer: () => box, environment })
      expect(keys.keyFor(row)).toBeNull()
      expect(keys.describe(row)).toEqual({ key: null, problem: 'unreadable' })
    }),
    { numRuns: 60 },
  )
})

test('a web address in the key field is refused and never hidden from chats and files afterwards (NEW)', () => {
  const around = fc.stringMatching(/^[a-z0-9]{0,12}$/)
  fc.assert(
    fc.property(around, fc.webUrl(), around, (before, url, after) => {
      const pasted = `${before}${url}${after}`
      const row = { id: 'x3', origin: 'https://a.example', keySealed: null }
      const plain = providerKeys({ sealer: () => box, environment: new EnvironmentKeys() })
      expect(() => plain.seal(row, pasted)).toThrow(/^A key is not a web address$/)
      const environment = takeEnvironmentKeys({
        SCORE_KEY_X3: pasted,
        SCORE_KEY_X3_ORIGIN: row.origin,
      })
      const keys = providerKeys({ sealer: () => box, environment })
      expect(keys.keyFor(row)).toBeNull()
      expect(keys.describe(row)).toEqual({ key: null, problem: 'unreadable' })
      expect(redactKeys(`see ${pasted} there`)).toBe(`see ${pasted} there`)
    }),
    { numRuns: 60 },
  )
})
