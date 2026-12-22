import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { profileTexts } from '../src/domain/score-agents/store.ts'
import { chainTo, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts'
import { storeAgent, storeProfile, storeRun } from './engines/engines-helpers.ts'

// RT.R7-1: the rehearsal of the `hermes_copies` migration, which rebuilds `agent_profiles`, and what its CHECKs hold.

const AT = '2026-12-22T00:00:00.000Z'
const LATER = '2026-12-23T00:00:00.000Z'
const all = (sqlite: DatabaseSync, sql: string) => sqlite.prepare(sql).all()
const rowsOf = (sqlite: DatabaseSync) =>
  Object.fromEntries(
    (
      all(
        sqlite,
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name != 'schema_migrations' ORDER BY name",
      ) as { name: string }[]
    ).map(({ name }) => [name, all(sqlite, `SELECT * FROM "${name}"`)]),
  )
const schemaOf = (sqlite: DatabaseSync) =>
  Object.fromEntries(
    (
      all(sqlite, "SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE '%hermes_%'") as {
        name: string
        sql: string | null
      }[]
    ).map(({ name, sql }) => [name, sql]),
  )
const bare = (sql: string) => sql.replace(/--.*$/gm, '').replace(/\s+/g, ' ').replaceAll('"', '')
const sound = (sqlite: DatabaseSync) => {
  expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([])
  expect(all(sqlite, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
  expect(all(sqlite, 'PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }])
}

test('a used database keeps every row and the whole schema but for the one CHECK', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('hermes_copies', 'before'))
  storeProfile(db, 'lead', 'score')
  storeProfile(db, 'builder', 'codex')
  storeProfile(db, 'reviewer', 'score', true)
  storeAgent(db, 'builder', 'codex')
  storeRun(db, 'run', 'builder', 'codex')
  // Every column with a value that isn't its default.
  insertRow(sqlite, 'agent_profiles', {
    ...{ id: 'designer', name: 'Designer', role: 'Draws', engine: 'score' },
    ...{ provider_id: 'example', model: 'example-large', effort: 'high' },
    fallbacks: '[{"providerId":"example","model":"example-small"}]',
    ...{ sandbox: 'local', network: 1, workspace: '/tmp/designer' },
    imported_from: '{"copy":"first"}',
    ...{ created_at: AT, updated_at: LATER, removed_at: null },
  })
  for (const [agent, section, revision, text] of [
    ['designer', 'persona', 3, 'Careful — ünï 🎨\r\n'],
    ['designer', 'instructions', 1, ''],
    ['reviewer', 'persona', 2, 'Reads twice.'],
  ] as const)
    insertRow(sqlite, 'agent_profile_texts', {
      ...{ agent_id: agent, section, revision, text, updated_at: AT },
    })
  const [rows, schema] = [rowsOf(sqlite), schemaOf(sqlite)]
  migrate(db, chainTo('hermes_copies', 'with'))
  expect(rowsOf(sqlite)).toEqual({ ...rows, hermes_copies: [], hermes_left: [] })
  const { agent_profiles: before, ...others } = schema
  const { agent_profiles: after, ...othersNow } = schemaOf(sqlite)
  expect(othersNow).toEqual(others)
  expect(bare(after!)).toBe(
    bare(before!).replace("('score', 'codex')", "('score', 'codex', 'hermes')"),
  )
  expect(bare(after!)).not.toBe(bare(before!))
  sound(sqlite)
  // The texts still belong to their profile, and it can go back to Hermes without losing them.
  expect(
    takesRow(sqlite, 'agent_profile_texts', {
      agent_id: 'nobody',
      section: 'persona',
      revision: 1,
      text: '',
      updated_at: AT,
    }),
  ).toBe(false)
  sqlite.exec("UPDATE agent_profiles SET engine = 'hermes' WHERE id = 'designer'")
  expect(profileTexts(sqlite, 'designer').persona).toEqual({
    text: 'Careful — ünï 🎨\r\n',
    revision: 3,
  })
})

test('on a new database: a bad row per CHECK is refused, and so is a second open move', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, migrationDir)
  sound(sqlite)
  storeProfile(db, 'lead', 'hermes')
  const profile: Row = {
    id: 'builder',
    name: 'Builder',
    engine: 'hermes',
    created_at: AT,
    updated_at: AT,
  }
  expect(takesRow(sqlite, 'agent_profiles', profile)).toBe(true)
  const badProfiles: Row[] = [
    { engine: 'claude-code' },
    { engine: 'score' },
    { provider_id: 'nobody' },
    { fallbacks: 'x' },
    { fallbacks: '[1,2,3,4]' },
    { sandbox: 'none' },
    { network: 2 },
    { imported_from: 'x' },
  ]
  for (const change of badProfiles)
    expect(
      takesRow(sqlite, 'agent_profiles', { ...profile, ...change }),
      JSON.stringify(change),
    ).toBe(false)

  const copy: Row = {
    ...{ id: 'first', agent_id: 'lead', to_engine: 'score', moved_at: AT, returned_at: null },
    ...{ sources: '[]', taken: '{}' },
  }
  const badCopies: Row[] = [
    { to_engine: 'hermes' },
    { sources: 'x' },
    { taken: 'x' },
    { agent_id: null },
    { moved_at: null },
  ]
  for (const change of badCopies)
    expect(takesRow(sqlite, 'hermes_copies', { ...copy, ...change }), JSON.stringify(change)).toBe(
      false,
    )
  insertRow(sqlite, 'hermes_copies', copy)
  expect(takesRow(sqlite, 'hermes_copies', { ...copy, id: 'second' })).toBe(false)
  expect(takesRow(sqlite, 'hermes_copies', { ...copy, id: 'second', to_engine: 'codex' })).toBe(
    false,
  )
  expect(takesRow(sqlite, 'hermes_copies', { ...copy, id: 'second', agent_id: 'builder' })).toBe(
    true,
  )
  // Any number of moves that were taken back, and one more after them.
  sqlite.exec(`UPDATE hermes_copies SET returned_at = '${LATER}'`)
  insertRow(sqlite, 'hermes_copies', { ...copy, id: 'second', returned_at: LATER })
  expect(takesRow(sqlite, 'hermes_copies', { ...copy, id: 'third' })).toBe(true)

  const left: Row = { agent_id: 'lead', name: 'Lead', left_at: AT }
  expect(takesRow(sqlite, 'hermes_left', { ...left, name: null })).toBe(false)
  insertRow(sqlite, 'hermes_left', left)
  expect(takesRow(sqlite, 'hermes_left', left)).toBe(false)
})
