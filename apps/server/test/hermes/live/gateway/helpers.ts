import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { migrate, openDatabase } from '../../../../src/db/index.ts'
import { createIngest } from '../../../../src/hub/ingest.ts'
import { GatewayClient } from '../../../../src/hermes/live/gateway.ts'
import { RunIntents } from '../../../../src/hermes/live/intents.ts'
import { FakeGateway } from './fake-gateway.ts'

let template: string | undefined
/** An empty database with every migration, made once for each test file: a property test needs a fresh one for each case. */
function migrated(): string {
  if (template) return template
  const file = join(mkdtempSync(join(tmpdir(), 'score-gateway-db-')), 'score.db')
  const db = openDatabase(file)
  migrate(db, fileURLToPath(new URL('../../../../migrations/', import.meta.url)))
  // Closing writes everything into the one file.
  db.close()
  return (template = file)
}

export function setup() {
  const home = mkdtempSync(join(tmpdir(), 'score-gateway-'))
  mkdirSync(join(home, 'hermes-keys'), { mode: 0o700 })
  const fake = new FakeGateway()
  for (const [profile, key] of fake.keys)
    writeFileSync(join(home, 'hermes-keys', profile), key, { mode: 0o600 })
  copyFileSync(migrated(), join(home, 'score.db'))
  const db = openDatabase(join(home, 'score.db'))
  const ingest = createIngest(db)
  const gateway = new GatewayClient({ scoreHome: home, db, fetch: fake.fetch })
  const intents = new RunIntents({ db, gateway, sink: ingest })
  return { home, db, ingest, gateway, intents, fake }
}
