import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { claimFolder, folderOfAgent } from '../src/knowledge/memory/places.ts'
import { dir, migrationDir, open } from './db-helpers.ts'
import { storeAgent, storeProfile } from './engines/engines-helpers.ts'

// Migration 0148 (RT.U2-13). What becomes of the rows and of the old summaries: `knowledge/memory-rows.property.test.ts` and
// `fake/old-home.test.ts`.

const AT = '2026-12-01T00:00:00.000Z'

test('each agent of now has the folder with its id, a removed one has none, and the notes wait untouched', () => {
  const old = join(dir, 'before-memory-moved')
  mkdirSync(old)
  for (const name of readdirSync(migrationDir))
    if (name.endsWith('.sql') && name < '0148') cpSync(join(migrationDir, name), join(old, name))
  const db = open()
  const { sqlite } = db
  migrate(db, old)
  storeProfile(db, 'writer', 'score')
  storeProfile(db, 'gone', 'score', true)
  storeAgent(db, 'coder', 'codex')
  storeAgent(db, 'past', 'codex', true)
  const project = sqlite.prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
  project.run('Lead', '{}')
  project.run('left', JSON.stringify({ lifecycle: { state: 'removed' } }))
  sqlite
    .prepare(
      `INSERT INTO score_memory (id, agent_id, text, written_by, created_at) VALUES ('m-0123456789ab', 'writer', 'Uses tabs', 'person', ?)`,
    )
    .run(AT)

  migrate(db, migrationDir)

  const folders = sqlite.prepare('SELECT name, agent_id, left_at FROM memory_folders ORDER BY name')
  expect(folders.all()).toEqual(
    ['Lead', 'coder', 'writer'].map((id) => ({ name: id, agent_id: id, left_at: null })),
  )
  expect(sqlite.prepare('SELECT text FROM score_memory').all()).toEqual([{ text: 'Uses tabs' }])
  // A folder of a removed agent that is on the disk goes to nobody else who has its id now.
  mkdirSync(join(dir, 'vault/Memory/left'), { recursive: true })
  expect(folderOfAgent(sqlite, 'left')).toBeNull()
  expect(claimFolder(sqlite, join(dir, 'vault'), 'left')).toBe('Memory/left 2')
  // One folder has one agent, and an agent one folder.
  expect(() =>
    sqlite.exec("INSERT INTO memory_folders (fold, name, agent_id) VALUES ('x', 'x', 'writer')"),
  ).toThrow('UNIQUE')
})
