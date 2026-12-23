import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { endGrants } from '../runtimes/score/grants.ts'
import { closeSharedBrowserApprovals } from './approval-runs.ts'

// The shared browser holds the person's own sign-ins, and Chrome runs in it without its inner sandbox. It is off until the
// person turns it on with the password (owner, 2026-12-23).

const KEY = 'shared-browser.on'

export const sharedBrowserIsOn = (sqlite: DatabaseSync): boolean =>
  sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(KEY)?.['value'] === 'true'

/** Off ends what was allowed there too, and the cards that ask for it: turned on again, it asks anew. */
export function turnSharedBrowser(
  sqlite: DatabaseSync,
  on: boolean,
  now: string,
): DomainEventDraft[] {
  sqlite
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    )
    .run(KEY, String(on))
  if (on) return []
  endGrants(sqlite, 'shared-browser', now)
  return closeSharedBrowserApprovals(sqlite, now)
}

/** Agents that could have had a screen and are gone, whichever engine they ran on last. */
export const removedAgents = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare(
      `SELECT p.id FROM agent_profiles p LEFT JOIN agent_lifecycle l ON l.agent_id = p.id
       WHERE p.id != 'shared' AND (p.removed_at IS NOT NULL OR l.state = 'removed')`,
    )
    .all()
    .map((row) => String(row['id']))
