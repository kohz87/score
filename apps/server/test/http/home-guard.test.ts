import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'
import { setup } from '../helpers/test-db.ts'
import { scoreTeam } from '../helpers/score-team.ts'

// 2026-10-19: test servers built with a test database and the default home (~/.score) ran the start-up cleanups
// against the owner's real home and deleted a live agent's files. Cleanups that delete what the database doesn't
// name only run against the home the database lives in.
function seedHome() {
  const home = mkdtempSync(join(tmpdir(), 'score-other-home-'))
  mkdirSync(join(home, 'knowledge-staging'), { recursive: true, mode: 0o700 })
  writeFileSync(join(home, 'knowledge-staging', 'kept-zip'), 'x', { mode: 0o600 })
  return home
}

test('a server whose database lives elsewhere leaves that home’s staged zips alone', async () => {
  const env = setup()
  const other = seedHome()
  // Only a server with a vault opens the staging folder.
  const knowledge = new KnowledgeVault({
    ...{ vault: join(other, 'vault'), db: env.db, seed: false, watch: false },
    emit: () => Promise.resolve(),
  })
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: other }),
    logger: false,
    port: scoreTeam({ db: env.db, ingest: env.ingest }).port,
    db: env.db,
    ingest: env.ingest,
    knowledge,
  })
  await app.ready()
  expect(readdirSync(join(other, 'knowledge-staging'))).toEqual(['kept-zip'])
  await app.close()
})

test('tests never see the real home', async () => {
  const { homedir } = await import('node:os')
  expect(homedir()).toContain('score-test-root-')
})
