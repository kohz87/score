import { CreateModelProviderRequestSchema, ModelProviderIdSchema } from '@score/contract'
import fc from 'fast-check'
import { cpSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { providerRef } from '../src/domain/model-provider-ref.ts'
import { dir, migrationDir, open } from './db-helpers.ts'
import { storeAgent, storeRun } from './engines/engines-helpers.ts'

// RT.R2-1: migrations 0114 to 0117 (RT-runtime.md 12.1), and what their CHECKs hold (13 #19).

const AT = '2026-12-22T00:00:00.000Z'
const rowsOf = (sqlite: DatabaseSync) => {
  const names = sqlite
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name != 'schema_migrations' ORDER BY name",
    )
    .all() as { name: string }[]
  return Object.fromEntries(
    names.map(({ name }) => [name, sqlite.prepare(`SELECT * FROM "${name}"`).all()]),
  )
}
const schemaOf = (sqlite: DatabaseSync) =>
  Object.fromEntries(
    (
      sqlite.prepare('SELECT name, sql FROM sqlite_schema').all() as {
        name: string
        sql: string | null
      }[]
    ).map(({ name, sql }) => [name, sql]),
  )

test('0114 to 0117 change no row and no table of a used database', () => {
  const old = join(dir, 'old')
  mkdirSync(old)
  const files = readdirSync(migrationDir).filter((name) => name.endsWith('.sql'))
  const upTo = join(dir, 'up-to-0117')
  mkdirSync(upTo)
  for (const name of files) {
    if (name < '0114') cpSync(join(migrationDir, name), join(old, name))
    if (name < '0118') cpSync(join(migrationDir, name), join(upTo, name))
  }
  const db = open()
  const { sqlite } = db
  migrate(db, old)
  sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, members, created_at, updated_at)
       VALUES ('room', 'room', 'room', '["lead","builder"]', ?, ?)`,
    )
    .run(AT, AT)
  sqlite
    .prepare(
      `INSERT INTO jobs (id, room_id, title, session_scheme, created_at, updated_at)
       VALUES ('job', 'room', 'Job', 'job', ?, ?)`,
    )
    .run(AT, AT)
  storeAgent(db, 'builder', 'codex')
  storeAgent(db, 'reviewer', 'opencode', true)
  storeRun(db, 'run-1', 'lead', 'hermes')
  storeRun(db, 'run-2', 'builder', 'codex')
  // Two jobs: the room's own default one as well.
  const [rows, schema] = [rowsOf(sqlite), schemaOf(sqlite)]
  expect(
    [rows.rooms, rows.jobs, rows.coding_agents, rows.runs].map((list) => list!.length),
  ).toEqual([1, 2, 2, 2])
  migrate(db, upTo)
  expect(rowsOf(sqlite)).toMatchObject(rows)
  for (const [name, list] of Object.entries(rows)) expect(rowsOf(sqlite)[name]).toEqual(list)
  expect(schemaOf(sqlite)).toMatchObject(schema)
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(sqlite.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }])
})

test('the design holds the same SQL as the files, but for their first comment', () => {
  const design = readFileSync(
    new URL('../../../docs/design/RT-runtime.md', import.meta.url),
    'utf8',
  )
  const section = design.slice(design.indexOf('### 12.1 SQL'))
  const names = readdirSync(migrationDir).filter((name) => name >= '0114' && name < '0118')
  expect(names).toHaveLength(4)
  for (const name of names) {
    const after = section.slice(section.indexOf(`\`${name}\``))
    const shown = /```sql\n([\s\S]*?)```/.exec(after)![1]
    const file = readFileSync(join(migrationDir, name), 'utf8').replace(/^(?:--.*\n)+/, '')
    expect(shown, name).toBe(file)
  }
})

describe('on a new database', () => {
  let sqlite: DatabaseSync
  beforeEach(() => {
    const db = open()
    migrate(db, migrationDir)
    sqlite = db.sqlite
  })

  type Row = Record<string, string | number | null>
  const insert = (table: string, row: Row) =>
    sqlite
      .prepare(
        `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row)
          .map(() => '?')
          .join(', ')})`,
      )
      .run(...Object.values(row))
  /** Whether the database takes the row; it is not kept. A refusal must be a rule's, not a mistake of the test. */
  const takes = (table: string, row: Row): boolean => {
    sqlite.exec('SAVEPOINT try')
    try {
      insert(table, row)
      return true
    } catch (error) {
      expect(String(error)).toMatch(/constraint failed/)
      return false
    } finally {
      sqlite.exec('ROLLBACK TO try; RELEASE try')
    }
  }
  const provider: Row = {
    id: 'example',
    kind: 'openai-compatible',
    label: 'Example',
    base_url: 'https://models.example/v1',
    origin: 'https://models.example',
    pricing: 'person',
    created_at: AT,
    updated_at: AT,
  }
  const version: Row = { id: 1, source: 'person', sha256: 'x', fetched_at: AT, state: 'accepted' }

  test('a model call holds an amount exactly when its cost is known, and only a good reply has one', () => {
    insert('price_versions', version)
    let taken = 0
    for (const outcome of ['started', 'ok', 'rejected', 'failed', 'cancelled'])
      for (const kind of ['reported', 'estimated', 'unknown'])
        for (const cost of [null, 0, 0.5, -1])
          for (const [input, output] of [
            [null, null],
            [10, null],
            [null, 10],
            [10, 10],
          ] as const)
            for (const price of [null, 1]) {
              const counted = input !== null && output !== null
              // Design 6.1. Without a good reply nothing is known: no amount, no tokens, no price.
              const allowed =
                outcome === 'ok'
                  ? (price === null || counted) &&
                    (kind === 'unknown'
                      ? cost === null
                      : cost !== null &&
                        cost >= 0 &&
                        // Only an endpoint that costs nothing is estimated without a price.
                        (kind === 'reported' || price !== null || cost === 0))
                  : kind === 'unknown' &&
                    cost === null &&
                    input === null &&
                    output === null &&
                    price === null
              const row = {
                run_id: 'run',
                n: 1,
                purpose: 'turn',
                provider_id: 'example',
                model: 'm',
                outcome,
                cost_kind: kind,
                cost_usd: cost,
                input_tokens: input,
                output_tokens: output,
                price_version: price,
                started_at: AT,
              }
              expect(takes('model_calls', row), JSON.stringify(row)).toBe(allowed)
              if (allowed) taken += 1
            }
    // 4 without a good reply; with one: 5 unknown, 10 reported, 6 estimated.
    expect(taken).toBe(25)
    // The state a call is written in before it is sent: unknown unless something says otherwise.
    insert('model_calls', {
      run_id: 'run',
      n: 1,
      purpose: 'turn',
      provider_id: 'example',
      model: 'm',
      outcome: 'started',
      started_at: AT,
    })
    expect(sqlite.prepare('SELECT cost_kind, cost_usd FROM model_calls').get()).toEqual({
      cost_kind: 'unknown',
      cost_usd: null,
    })
  })

  test('a call has no count below zero, and one without a good reply has none at all', () => {
    const counts = [
      'input_tokens',
      'cached_tokens',
      'cache_write_tokens',
      'output_tokens',
      'reasoning_tokens',
    ]
    for (const outcome of ['started', 'ok', 'rejected', 'failed', 'cancelled'])
      for (const field of counts)
        for (const count of [null, -1, 0, 1]) {
          const row = {
            run_id: 'run',
            n: 1,
            purpose: 'turn',
            provider_id: 'example',
            model: 'm',
            outcome,
            started_at: AT,
            [field]: count,
          }
          const allowed = count === null || (outcome === 'ok' && count >= 0)
          expect(takes('model_calls', row), JSON.stringify(row)).toBe(allowed)
        }
  })

  test('a price list is refused with a reason or accepted without one, and no price is below zero', () => {
    expect(takes('price_versions', version)).toBe(true)
    expect(takes('price_versions', { ...version, reason: 'odd' })).toBe(false)
    expect(takes('price_versions', { ...version, state: 'rejected' })).toBe(false)
    expect(takes('price_versions', { ...version, state: 'rejected', reason: 'odd' })).toBe(true)
    insert('price_versions', version)
    const price = { version_id: 1, provider: 'example', model: 'm', input_usd: 1, output_usd: 2 }
    expect(takes('model_prices', price)).toBe(true)
    expect(takes('model_prices', { ...price, version_id: 2 })).toBe(false)
    for (const field of ['input_usd', 'output_usd', 'cache_read_usd', 'cache_write_usd'])
      expect(takes('model_prices', { ...price, [field]: -0.1 }), field).toBe(false)
  })

  test('a provider has a sealed key and its last four, or neither, and none once it was removed', () => {
    for (const sealed of [null, 'sealed'])
      for (const last4 of [null, 'wxyz', 'xyz'])
        for (const removed of [null, AT])
          expect(
            takes('model_providers', {
              ...provider,
              key_sealed: sealed,
              key_last4: last4,
              removed_at: removed,
            }),
          ).toBe(sealed === null ? last4 === null : last4 === 'wxyz' && removed === null)
    const plain = { ...provider, base_url: 'http://models.example/v1' }
    expect(takes('model_providers', plain)).toBe(false)
    expect(takes('model_providers', { ...plain, is_local: 1 })).toBe(true)
  })

  test('an address is taken as the URL parser writes it, whatever case it was typed in', () => {
    const typed = 'HTTPS://Models.Example/v1/'
    expect(CreateModelProviderRequestSchema.shape.baseUrl.safeParse(typed).success).toBe(true)
    // Why brief RT.R2-10 stores the parser's form: the CHECK compares letters.
    expect(takes('model_providers', { ...provider, base_url: typed })).toBe(false)
    const stored = new URL(typed).href.replace(/\/$/, '')
    expect(stored).toBe('https://models.example/v1')
    expect(takes('model_providers', { ...provider, base_url: stored })).toBe(true)
  })

  test('the database takes every provider id the contract does, and none that ends in -origin', () => {
    const id = fc.oneof(
      fc.string({ maxLength: 40 }),
      fc.stringMatching(/^[a-z0-9]{1,14}(-[a-z0-9]{1,14}){0,2}$/),
      fc.stringMatching(/^[a-z]{1,8}-origin$/),
    )
    fc.assert(
      fc.property(id, (value) => {
        const taken = takes('model_providers', { ...provider, id: value })
        if (ModelProviderIdSchema.safeParse(value).success) expect(taken).toBe(true)
        if (value.endsWith('-origin')) expect(taken).toBe(false)
      }),
      { numRuns: 300 },
    )
  })

  test('providerRef gives a provider without its key, and a removed one only when asked for', () => {
    insert('model_providers', { ...provider, key_sealed: 'sealed', key_last4: 'wxyz' })
    insert('model_providers', { ...provider, id: 'old', removed_at: AT })
    const shown = {
      kind: 'openai-compatible',
      label: 'Example',
      origin: 'https://models.example',
      pricing: 'person',
    }
    expect(providerRef(sqlite, 'example')).toEqual({ id: 'example', ...shown })
    expect(providerRef(sqlite, 'old')).toBeNull()
    expect(providerRef(sqlite, 'old', { removed: true })).toEqual({ id: 'old', ...shown })
    expect(providerRef(sqlite, 'none', { removed: true })).toBeNull()
  })

  test('a Score agent has a provider and a model, at most three fallbacks and two texts of 256 KB', () => {
    insert('model_providers', provider)
    const profile: Row = {
      id: 'builder',
      name: 'Builder',
      engine: 'score',
      provider_id: 'example',
      model: 'm',
      created_at: AT,
      updated_at: AT,
    }
    expect(takes('agent_profiles', profile)).toBe(true)
    const refused: Row[] = [
      { provider_id: null },
      { model: null },
      { provider_id: 'none' },
      { engine: 'claude-code' },
      // Until something tells a removed row of Hermes from an id Hermes holds.
      { engine: 'hermes' },
      { engine: 'hermes', removed_at: AT },
      { fallbacks: '[1,2,3,4]' },
      { sandbox: 'none' },
    ]
    for (const change of refused)
      expect(takes('agent_profiles', { ...profile, ...change }), JSON.stringify(change)).toBe(false)
    const codex = { ...profile, engine: 'codex', provider_id: null, model: null }
    expect(takes('agent_profiles', codex)).toBe(true)
    insert('agent_profiles', profile)
    const text = { agent_id: 'builder', section: 'persona', revision: 1, updated_at: AT }
    const three = '\u20ac'.repeat(87_381)
    expect(takes('agent_profile_texts', { ...text, text: `${three}a` })).toBe(true)
    expect(takes('agent_profile_texts', { ...text, text: `${three}ab` })).toBe(false)
    expect(takes('agent_profile_texts', { ...text, text: '', revision: 0 })).toBe(false)
    expect(takes('agent_profile_texts', { ...text, text: '', agent_id: 'lead' })).toBe(false)
  })

  test('only a summary covers earlier entries, and only a summary may have no turn', () => {
    sqlite.exec('PRAGMA foreign_keys = OFF')
    for (const role of ['user', 'assistant', 'tool', 'summary'])
      for (const covers of [null, 4, 5, 6])
        for (const turn of [null, 'turn'])
          expect(
            takes('score_entries', {
              agent_id: 'builder',
              session_id: 's',
              seq: 5,
              run_id: 'run',
              turn_id: turn,
              role,
              parts: '[]',
              covers_to: covers,
              created_at: AT,
            }),
          ).toBe(role === 'summary' ? covers === 4 : covers === null && turn !== null)
  })
})
