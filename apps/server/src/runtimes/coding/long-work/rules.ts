import type { FolderRules } from '@score/contract'
import { z } from 'zod'
import { FolderRulesSchema } from '@score/contract'
import type { ScoreDb } from '../../../db/index.ts'
import { realOf } from '../asks/files.ts'
import { changedFiles, checksOf } from './rules-files.ts'
import { tryChecks } from './rules-try.ts'

const Row = z.object({
  state: z.enum(['passed', 'failed', 'none']),
  files: z.string().transform((text) => z.record(z.string(), z.string()).parse(JSON.parse(text))),
  tried: z.string().transform((text) => FolderRulesSchema.shape.tried.parse(JSON.parse(text))),
  notes: z.string().transform((text) => FolderRulesSchema.shape.notes.parse(JSON.parse(text))),
  tried_at: z.string(),
})

/** Tried with exactly the files of now, and they held or there are none. */
export const holds = ({ state }: Pick<FolderRules, 'state'>): boolean =>
  state === 'passed' || state === 'none'

/** The checks of a folder, and whether they were seen to work (decision 245). A try counts only for the files it was made with. */
export class FolderRulesKeeper {
  private readonly trying = new Map<string, Promise<FolderRules>>()

  constructor(
    private readonly deps: {
      db: ScoreDb
      env: () => Record<string, string>
      /** Test seam: how long one check may take. */
      checkMs?: number | undefined
    },
  ) {}

  read(given: string): FolderRules {
    const folder = realOf(given)
    const checks = checksOf(folder)
    const value = this.deps.db.sqlite
      .prepare(
        'SELECT state, files, tried, notes, tried_at FROM folder_rule_tries WHERE folder = ?',
      )
      .get(folder)
    const row = value === undefined ? null : Row.parse(value)
    const changed = row ? changedFiles(row.files, checks.files) : []
    return {
      ...{ folder, state: row === null ? 'new' : changed.length > 0 ? 'changed' : row.state },
      triedAt: row?.tried_at ?? null,
      instructions: checks.instructions,
      before: [...new Set([...checks.before.map(({ name }) => name), ...checks.untried])],
      after: checks.after,
      changed,
      ...{ tried: row?.tried ?? [], notes: row?.notes ?? [] },
    }
  }

  /** One at a time for each folder: who comes meanwhile gets the same answer. */
  try(given: string): Promise<FolderRules> {
    const folder = realOf(given)
    const known = this.trying.get(folder)
    if (known) return known
    const made = this.make(folder).finally(() => this.trying.delete(folder))
    this.trying.set(folder, made)
    return made
  }

  private async make(folder: string): Promise<FolderRules> {
    // Read before the try: a file that changes meanwhile makes it count for nothing.
    const checks = checksOf(folder)
    const { state, tried, notes } = await tryChecks(checks, {
      ...{ folder, env: this.deps.env(), checkMs: this.deps.checkMs },
    })
    this.deps.db.tx((sqlite) =>
      sqlite
        .prepare(
          `INSERT INTO folder_rule_tries (folder, state, files, tried, notes, tried_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (folder) DO UPDATE SET state = excluded.state, files = excluded.files, tried = excluded.tried,
             notes = excluded.notes, tried_at = excluded.tried_at`,
        )
        .run(
          ...([folder, state, JSON.stringify(checks.files)] as const),
          ...([JSON.stringify(tried), JSON.stringify(notes), new Date().toISOString()] as const),
        ),
    )
    return this.read(folder)
  }
}
