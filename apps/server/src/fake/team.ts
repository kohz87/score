import type { DatabaseSync } from 'node:sqlite'
import type { ProviderKeys } from '../auth/provider-keys.ts'
import type { ScoreDb } from '../db/index.ts'
import { readAgent } from '../domain/agents.ts'
import { insertProvider, providerRow, setSealedKey } from '../domain/model-providers.ts'
import { isIdTaken } from '../engines/engine-of.ts'
import { McpAccessStore } from '../mcp/access.ts'
import { createPriceStore } from '../domain/prices/store.ts'
import { TEAM_MODEL, TEAM_PROVIDER } from './example-agents.ts'
import { seedHistory } from './history-seed.ts'
import { exampleMembers, makeMember } from './members.ts'
import { moveOldAgents } from './old-home.ts'

// The team of fake mode: four agents on Score's own engine, whose models are made up (RT.R7-8). They go through the real
// engine, gate and stores; only the provider (`replies.ts`), the sandbox and the pages are not real.

const MARK = 'fake_team'
/** Opens nothing: no provider of fake mode reads it. It is there so that Connections shows how a stored key looks. */
const NO_KEY = 'made-up-and-no-key-0000'
/** An answer of the made-up model then costs $0.0042. */
const PRICE = {
  ...{ model: TEAM_MODEL, inputUsd: 20, outputUsd: 75, cacheReadUsd: null, cacheWriteUsd: null },
}

function makeProvider(sqlite: DatabaseSync, keys: Pick<ProviderKeys, 'seal'>, at: string): void {
  // Nothing has this address, and fake mode never asks it.
  const provider = {
    ...{ id: TEAM_PROVIDER, kind: 'openai-compatible' as const, label: 'Demo' },
    ...{ baseUrl: 'https://models.invalid/v1', local: false, pricing: 'person' as const },
  }
  if (!insertProvider(sqlite, provider, at)) return
  const row = providerRow(sqlite, TEAM_PROVIDER)!
  setSealedKey(sqlite, TEAM_PROVIDER, row.origin, keys.seal(row, NO_KEY), at)
}

/**
 * Makes the team once in a data folder. One of an earlier version has agents of the made-up Hermes: those are moved over with
 * their ids, and whoever the person removed stays removed. Answers the agents whose folder fake mode keeps.
 */
export function makeFakeTeam(
  db: ScoreDb,
  keys: Pick<ProviderKeys, 'seal'>,
  { keep, now }: { keep: ReadonlySet<string>; now: number },
): string[] {
  const at = new Date(now).toISOString()
  const mark = () =>
    db.sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(MARK) as
      { value: string } | undefined
  const known = mark()
  if (known) return known.value.split(' ').filter(Boolean)
  const made = db.tx((sqlite) => {
    makeProvider(sqlite, keys, at)
    const isNew = sqlite.prepare('SELECT 1 FROM agents_proj LIMIT 1').get() === undefined
    const ids = isNew
      ? exampleMembers().flatMap((member) => {
          if (isIdTaken(sqlite, member.id) || readAgent(sqlite, member.id)) return []
          makeMember(sqlite, member, at)
          return [member.id]
        })
      : moveOldAgents(sqlite, keep, at)
    seedHistory(sqlite, ids, now)
    sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(MARK, ids.join(' '))
    return ids
  })
  // A made-up price: without one a job with a spending cap would wait for the person after its first step.
  createPriceStore(db).savePersonPrice(TEAM_PROVIDER, PRICE, at)
  // Without it an agent can't say itself how a task ends.
  const access = new McpAccessStore(db)
  for (const id of made) access.patch(id, { enabled: true, writesEnabled: true })
  return made
}
