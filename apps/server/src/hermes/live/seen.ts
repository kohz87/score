import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'

// Whether there is, or ever was, a Hermes here (RT.U1-15). Without one Score names no Hermes agent, no problem of Hermes
// and no version to check. Once seen is seen for good: a Hermes that is away or was emptied is still guarded.

const KEY = 'hermes.seenAt'
/** What a Hermes that ran or was set up leaves in its folder. An empty folder, or one that isn't there, is no Hermes. */
export const HERMES_SIGNS = [
  'gateway_state.json',
  'config.yaml',
  'state.db',
  'kanban.db',
  'profiles',
] as const

/**
 * What Score's own records say, homes of earlier versions included, which kept no note of it. An agent "default" is no sign:
 * until RT.U1-15 it was stored where there was no Hermes too.
 */
const inRecords = (sqlite: DatabaseSync): boolean =>
  sqlite
    .prepare(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM meta WHERE key = ?)
         OR EXISTS (SELECT 1 FROM producers)
         OR EXISTS (SELECT 1 FROM agents_proj WHERE id <> 'default'
                      AND COALESCE(json_extract(detail, '$.runtime'), 'hermes') = 'hermes')
         OR EXISTS (SELECT 1 FROM hermes_copies)
         OR EXISTS (SELECT 1 FROM hermes_left)
         OR EXISTS (SELECT 1 FROM agent_lifecycle WHERE operation_id IS NOT NULL)
         OR EXISTS (SELECT 1 FROM runs WHERE runtime = 'hermes')`,
    )
    .get(KEY) !== undefined

export class HermesSeen {
  private yes = false
  private noted = false
  /** Read once: nothing is added to these records without a Hermes, which `note` hears of. */
  private recorded: boolean | undefined
  constructor(
    private readonly hermesHome: string,
    /** A build the person accepted was one they had. */
    private readonly acceptedBuilds: () => number,
  ) {}

  ever(db: ScoreDb | undefined): boolean {
    this.yes ||=
      HERMES_SIGNS.some((name) => existsSync(join(this.hermesHome, name))) ||
      this.acceptedBuilds() > 0 ||
      (db !== undefined && (this.recorded ??= db.read(inRecords)))
    return this.yes
  }

  /** It answered, or left its signs. Kept in the database, so that it still counts when its folder is gone. */
  note(db: ScoreDb | undefined, at: string): void {
    this.yes = true
    if (this.noted || !db) return
    this.noted = true
    db.tx((sqlite) =>
      sqlite
        .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING')
        .run(KEY, at),
    )
  }
}
