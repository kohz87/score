import {
  MemoryIdSchema,
  MemoryItemSchema,
  TeamSkillFileSchema,
  TeamSkillSchema,
} from '@score/contract'
import fc from 'fast-check'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts'
import { storeAgent, storeRun } from './engines/engines-helpers.ts'

// RT.R4-1: the tables for what a Score agent remembers and for the team's skills.

const AT = '2026-12-23T00:00:00.000Z'
const TABLES = ['score_memory', 'score_skill_agents', 'score_skill_files', 'score_skills']
const all = (sqlite: DatabaseSync, sql: string) => sqlite.prepare(sql).all()
const contents = (sqlite: DatabaseSync) =>
  Object.fromEntries(
    all(sqlite, "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .map((row) => String(row.name))
      .filter((name) => name !== 'schema_migrations')
      .map((name) => [name, all(sqlite, `SELECT * FROM "${name}"`)]),
  )
const schema = (sqlite: DatabaseSync) =>
  all(sqlite, 'SELECT type, name, sql FROM sqlite_schema ORDER BY name').filter(
    (row) =>
      !/^(?:score_(?:memory|skill)|sqlite_autoindex_score_(?:memory|skill))/.test(String(row.name)),
  )

test.each([false, true])(
  'it adds four empty tables and changes nothing else; used database: %s',
  (used) => {
    const db = open()
    const { sqlite } = db
    migrate(db, chainTo('score_memory_and_skills', 'before'))
    if (used) {
      const at = { created_at: AT, updated_at: AT }
      insertRow(sqlite, 'rooms', { id: 'r', name: 'r', kind: 'room', members: '["lead"]', ...at })
      storeAgent(db, 'builder', 'codex')
      storeRun(db, 'run-1', 'lead', 'hermes')
      storeRun(db, 'run-2', 'builder', 'score')
      expect(all(sqlite, 'SELECT id FROM runs')).toHaveLength(2)
    }
    const [rows, before] = [contents(sqlite), schema(sqlite)]
    migrate(db, chainTo('score_memory_and_skills', 'with'))
    const empty = Object.fromEntries(TABLES.map((name) => [name, []]))
    expect(contents(sqlite)).toEqual({ ...rows, ...empty })
    expect(schema(sqlite)).toEqual(before)
    expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([])
    expect(all(sqlite, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
  },
)

describe('on a new database', () => {
  let sqlite: DatabaseSync
  const insert = (table: string, row: Row) => insertRow(sqlite, table, row)
  const takes = (table: string, row: Row) => takesRow(sqlite, table, row)
  beforeEach(() => {
    const db = open()
    migrate(db, migrationDir)
    sqlite = db.sqlite
  })

  const note: Row = {
    id: 'm-0123456789ab',
    agent_id: 'builder',
    text: 'Demos are on Friday.',
    written_by: 'person',
    run_id: null,
    created_at: AT,
  }
  const skill: Row = {
    name: 'release-notes',
    description: 'How we write them.',
    digest: 'a'.repeat(64),
    created_at: AT,
    updated_at: AT,
  }

  // Half good values, half anything: enough rows of both kinds.
  const or = <T extends string | null>(good: fc.Arbitrary<T>) =>
    fc.oneof({ weight: 6, arbitrary: good }, { weight: 1, arbitrary: hostile })
  const hostile = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 70 }),
    fc.constantFrom('', '\0', 'a\0b', 'm-0123456789AB', 'm-0123456789ab\0', '-a', 'a b', 'é'),
    fc.constantFrom('yesterday', '2026-02-30T00:00:00.000Z', '2026-12-23T24:00:00.000Z'),
    fc.constantFrom('2026-12-23 00:00:00', `${AT}\0`, '-001-01-01T00:00:00.000Z'),
    fc.constantFrom('😀'.repeat(500), 'x'.repeat(501), `${'a'.repeat(64)}\0`, 'A'.repeat(64)),
  )
  const time = fc
    .date({ min: new Date(0), max: new Date('9999-12-31T23:59:59.999Z'), noInvalidDate: true })
    .map((date) => date.toISOString())
  const hex = (length: number) =>
    fc.string({
      unit: fc.constantFrom(...'0123456789abcdef'),
      minLength: length,
      maxLength: length,
    })

  test('a note the database takes is one the contract reads, with an id its routes take', () => {
    const seen = { taken: 0, refused: 0 }
    fc.assert(
      fc.property(
        or(fc.tuple(fc.constantFrom('m-', 'u-'), hex(12)).map((parts) => parts.join(''))),
        or(fc.string({ unit: 'binary', minLength: 1, maxLength: 60 })),
        or(time),
        (id, text, created_at) => {
          if (!takes('score_memory', { ...note, id, text, created_at }))
            return void (seen.refused += 1)
          seen.taken += 1
          expect(MemoryIdSchema.safeParse(id).success, id).toBe(true)
          MemoryItemSchema.parse({ id, text, source: 'Agent notes', at: created_at })
        },
      ),
      { numRuns: 500 },
    )
    expect(Math.min(seen.taken, seen.refused)).toBeGreaterThan(80)
  })

  test('a skill the database takes is one the contract reads', () => {
    const seen = { taken: 0, refused: 0 }
    const name = fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,63}$/)
    fc.assert(
      fc.property(
        fc.record({ name: or(name), description: or(fc.constant('d')), digest: or(hex(64)) }),
        or(time),
        or(fc.constant('SKILL.md')),
        or(fc.constant('builder')),
        (row, updated_at, path, agent_id) => {
          sqlite.exec('SAVEPOINT skill')
          try {
            const tables: [string, Row][] = [
              ['score_skills', { ...row, created_at: AT, updated_at }],
              ['score_skill_files', { skill: row.name, path, text: '' }],
              ['score_skill_agents', { skill: row.name, agent_id, created_at: AT }],
            ]
            for (const [table, values] of tables) {
              if (!takes(table, values)) return void (seen.refused += 1)
              insert(table, values)
            }
            seen.taken += 1
            TeamSkillFileSchema.parse({ path, text: '' })
            TeamSkillSchema.parse({
              ...row,
              files: [{ path, bytes: 0 }],
              agents: [agent_id],
              updatedAt: updated_at,
            })
          } finally {
            sqlite.exec('ROLLBACK TO skill; RELEASE skill')
          }
        },
      ),
      { numRuns: 500 },
    )
    expect(Math.min(seen.taken, seen.refused)).toBeGreaterThan(80)
  })

  test('a person’s delete leaves the row without its text, and the note outlives its run', () => {
    insert('score_memory', { ...note, written_by: 'agent', run_id: 'a-run-long-gone' })
    sqlite.prepare("UPDATE score_memory SET text = ' ', removed_at = ?").run(AT)
    expect(all(sqlite, 'SELECT text FROM score_memory')).toEqual([{ text: ' ' }])
  })

  test('a removed skill takes its files and its agents with it', () => {
    insert('score_skills', skill)
    insert('score_skill_files', { skill: 'release-notes', path: 'SKILL.md', text: 'x' })
    insert('score_skill_agents', { skill: 'release-notes', agent_id: 'builder', created_at: AT })
    sqlite.exec('DELETE FROM score_skills')
    for (const table of TABLES) expect(all(sqlite, `SELECT * FROM ${table}`), table).toEqual([])
  })
})
