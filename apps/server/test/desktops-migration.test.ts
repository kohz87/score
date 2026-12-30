import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { chainTo, migrationDir, open } from './db-helpers.ts'
import { storeAgent, storeProfile } from './engines/engines-helpers.ts'

// Decision 263: what was chosen before a Linux desktop could be stays as it was, and no agent has both.

test('an agent with a browser keeps it, one without has nothing, and both at once can’t be stored', () => {
  const db = open()
  migrate(db, chainTo('desktops', 'before'))
  const { sqlite } = db
  for (const id of ['sees', 'blind']) {
    storeAgent(db, `code-${id}`, 'codex')
    storeProfile(db, id, 'score')
  }
  sqlite.exec("UPDATE coding_agents SET browser = 1 WHERE id = 'code-sees'")
  sqlite.exec("UPDATE agent_profiles SET screen = 1 WHERE id = 'sees'")
  migrate(db, migrationDir)
  expect(
    sqlite.prepare('SELECT id, browser, desktop FROM coding_agents ORDER BY id').all(),
  ).toEqual([
    { id: 'code-blind', browser: 0, desktop: 0 },
    { id: 'code-sees', browser: 1, desktop: 0 },
  ])
  expect(sqlite.prepare("SELECT screen, desktop FROM agent_profiles WHERE id = 'sees'").get()).toEqual({ screen: 1, desktop: 0 }) // prettier-ignore
  expect(() => sqlite.exec('UPDATE coding_agents SET desktop = 1')).toThrow('CHECK')
  expect(() => sqlite.exec('UPDATE agent_profiles SET desktop = 1')).toThrow('CHECK')
  sqlite.exec('UPDATE coding_agents SET browser = 0, desktop = 1')
  sqlite.exec('UPDATE agent_profiles SET screen = 0, desktop = 1')
})
