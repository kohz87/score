import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { pruneAuxiliary } from '../../src/hub/retention-aux.ts'

let dir: string
let db: ScoreDb
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-retention-fb3-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const DAY = 86_400_000

// fix-argon A3 (13c344e9): mcp_posts only ever grew; the hourly pass deletes rows older than a day and nothing newer.
test('the hourly pass keeps exactly the mcp_posts of the last day, for any ages', () => {
  const now = Date.parse('2026-10-09T12:00:00.000Z')
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 30 * DAY }), { maxLength: 20 }), (ages) => {
      db.sqlite.exec('DELETE FROM mcp_posts')
      const post = db.sqlite.prepare('INSERT INTO mcp_posts (agent_id, tool, at) VALUES (?, ?, ?)')
      for (const age of ages) post.run('lead', 'rooms.post', now - age)
      const stale = ages.filter((age) => age > DAY).length
      expect(pruneAuxiliary(db, { now }).mcpPosts).toBe(stale)
      const left = db.sqlite.prepare('SELECT at FROM mcp_posts').all() as { at: number }[]
      expect(left).toHaveLength(ages.length - stale)
      for (const row of left) expect(now - row.at).toBeLessThanOrEqual(DAY)
    }),
    { numRuns: 30 },
  )
})
