import { expect, test } from 'vitest'
import { Troubles } from '../../src/db/row-by-row.ts'
import { endOld, openSuggestions } from '../../src/domain/looking/suggestions.ts'
import { openMigrated, tempDir } from '../orchestration/harness-db.ts'

test('a suggestion that can’t be read ends, is told of once, and keeps no other from ending', () => {
  const { dir, cleanup } = tempDir('looking-')
  const db = openMigrated(dir)
  try {
    const now = '2026-12-21T08:00:00.000Z'
    for (const [id, at] of [
      ['bad', now],
      ['old', '2026-01-01T08:00:00.000Z'],
    ] as const)
      db.sqlite
        .prepare(
          `INSERT INTO home_suggestions (id, agent_id, at, title, why, source, source_key, pieces, outside)
           VALUES (?1, 'lead', ?2, 'A title', 'Why', ?3, ?1, '{}', 0)`,
        )
        .run(id, at, id === 'old' ? '{"kind":"task","label":"A task","link":null}' : '{}')
    const said: string[] = []
    const troubles = new Troubles((error) => said.push(error.message))
    expect(openSuggestions(db.sqlite, 'lead', now)).toEqual([])
    expect(endOld(db.sqlite, 'lead', now, troubles)).toBe(2)
    expect(endOld(db.sqlite, 'lead', now, troubles)).toBe(0)
    expect(said[0]).toContain('Suggestion bad')
  } finally {
    db.close()
    cleanup()
  }
})
