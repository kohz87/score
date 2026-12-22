import fc from 'fast-check'
import { expect, test } from 'vitest'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { migrated, NOW, storeProfile } from '../engines/engines-helpers.ts'

test('a removed Score agent’s token opens nothing, whether or not it was ever renamed (which leaves a ready lifecycle row)', () => {
  const db = migrated()
  let made = 0
  fc.assert(
    fc.property(
      fc.constantFrom('never', 'before the token', 'after the token'),
      fc.boolean(),
      (renamed, writes) => {
        const id = `score-${++made}`
        const rename = () =>
          db.sqlite
            .prepare(
              "INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES (?, ?, 'ready')",
            )
            .run(id, crypto.randomUUID())
        storeProfile(db, id, 'score')
        if (renamed === 'before the token') rename()
        const access = new McpAccessStore(db)
        access.patch(id, { enabled: true, writesEnabled: writes })
        const token = access.issueToken(id)
        if (renamed === 'after the token') rename()
        expect(access.agentForToken(token)).toEqual({ agentId: id })
        expect(access.get(id)).toMatchObject({ enabled: true, hasToken: true })
        db.sqlite.prepare('UPDATE agent_profiles SET removed_at = ? WHERE id = ?').run(NOW, id)
        expect(access.agentForToken(token)).toBeUndefined()
        expect(access.get(id)).toEqual({
          enabled: false,
          writesEnabled: false,
          hasToken: false,
          tokenCreatedAt: null,
        })
      },
    ),
    { numRuns: 12 },
  )
})
