import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { dir, migrationDir, open } from './db-helpers.ts'

// Migration 0143 builds both search tables of Knowledge again with folder and tags. The texts are copied, so an older
// database finds everything at once, before the vault is read again.

const HASH = '0'.repeat(64)

test('texts of an older database are found after the update, also by folder and tag', () => {
  const old = join(dir, 'before-the-tree')
  mkdirSync(old)
  for (const name of readdirSync(migrationDir))
    if (name.endsWith('.sql') && name < '0143') cpSync(join(migrationDir, name), join(old, name))
  const db = open()
  const { sqlite } = db
  migrate(db, old)
  const note = sqlite.prepare(
    `INSERT INTO knowledge_notes (id, path, title, mtime_ms, size, hash, frontmatter_json) VALUES (?, ?, ?, 1, 1, ?, ?)`,
  )
  note.run(7, 'Trips/Sea/Harbour.md', 'Harbour', HASH, '{"tags":["boats"]}')
  note.run(9, 'Top.md', 'Top', HASH, '{}')
  const text = sqlite.prepare(
    'INSERT INTO knowledge_fts (rowid, path, title, body) VALUES (?, ?, ?, ?)',
  )
  text.run(7, 'Trips/Sea/Harbour.md', 'Harbour', 'lighthouse')
  text.run(9, 'Top.md', 'Top', 'mountain')
  const file = sqlite.prepare(
    `INSERT INTO knowledge_documents (id, path, type, mtime_ms, size, hash, versioned, text_status)
     VALUES (?, ?, ?, 1, 1, ?, 1, ?)`,
  )
  file.run(3, 'Trips/plan.pdf', 'pdf', HASH, 'indexed')
  file.run(4, 'Trips/photo.png', 'image', HASH, 'none')
  sqlite
    .prepare('INSERT INTO knowledge_doc_fts (rowid, path, title, body) VALUES (3, ?, ?, ?)')
    .run('Trips/plan.pdf', 'plan.pdf', 'timetable')

  migrate(db, migrationDir)

  const rows = (table: string, words: string) =>
    sqlite.prepare(`SELECT rowid FROM ${table} WHERE ${table} MATCH ? ORDER BY rowid`).all(words)
  expect(rows('knowledge_fts', 'lighthouse')).toEqual([{ rowid: 7 }])
  expect(rows('knowledge_fts', 'folder:sea')).toEqual([{ rowid: 7 }])
  expect(rows('knowledge_fts', 'tags:boats')).toEqual([{ rowid: 7 }])
  expect(rows('knowledge_fts', 'mountain')).toEqual([{ rowid: 9 }])
  expect(rows('knowledge_doc_fts', 'timetable')).toEqual([{ rowid: 3 }])
  // A picture has no text: it is found by its name and folder now.
  expect(rows('knowledge_doc_fts', 'photo')).toEqual([{ rowid: 4 }])
  expect(rows('knowledge_doc_fts', 'folder:trips')).toEqual([{ rowid: 3 }, { rowid: 4 }])
})
