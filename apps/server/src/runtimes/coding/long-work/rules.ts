import type { DatabaseSync } from 'node:sqlite'
import type { FolderRules } from '@score/contract'
import { z } from 'zod'
import { FolderRulesSchema } from '@score/contract'
import type { ScoreDb } from '../../../db/index.ts'
import { realOf } from '../asks/files.ts'
import { changedFiles, checksOf, newInCopy, WRITTEN } from './rules-files.ts'
import { tryChecks, type Tried, type TryResult } from './rules-try.ts'

const TriedRow = FolderRulesSchema.shape.tried.element.extend({ form: z.string() })
const Row = z.object({
  state: z.enum(['passed', 'failed', 'none']),
  files: z.string().transform((text) => z.record(z.string(), z.string()).parse(JSON.parse(text))),
  tried: z.string().transform((text) => z.array(TriedRow).parse(JSON.parse(text))),
  notes: z.string().transform((text) => FolderRulesSchema.shape.notes.parse(JSON.parse(text))),
  tried_at: z.string(),
})

/** Tried with exactly the files of now, and they held or there are none. */
export const holds = ({ state }: Pick<FolderRules, 'state'>): boolean =>
  state === 'passed' || state === 'none'

/** One try, before anybody has kept it. */
export interface Look extends TryResult {
  files: Record<string, string>
  /** Files that changed while it was made: then it says nothing. */
  moved: string[]
}
/** How it was asked is Score's own note, not for the page. */
const withoutForm = (row: z.infer<typeof TriedRow>): FolderRules['tried'][number] => {
  const one: FolderRules['tried'][number] & { form?: string } = { ...row }
  delete one.form
  return one
}
const NAMED_MOST = 50
/** By name, those of the project first. */
const watchedOf = (files: Record<string, string>): Pick<FolderRules, 'watched' | 'watchedMore'> => {
  const names = Object.keys(files).sort(
    (a, b) => Number(a.startsWith('/')) - Number(b.startsWith('/')) || (a < b ? -1 : 1),
  )
  return {
    watched: names.slice(0, NAMED_MOST),
    watchedMore: Math.max(0, names.length - NAMED_MOST),
  }
}
/** Kinds of files that checks write for themselves. Never a script. */
const NOTES = /\.(?:json|jsonl|txt|csv|db|sqlite|lock|cache|tmp|state|stamp)$|\/[^./]+$/

/** The checks of a folder, and whether they were seen to work (decision 245). A try counts only for the files it was made with. */
export class FolderRulesKeeper {
  private readonly looking = new Map<
    string,
    { look: Promise<Look>; waiting: number; stop: AbortController }
  >()
  /** Made-up commands that got another answer since the try that counts, by folder. Each long turn finds out again. */
  private readonly others = new Map<string, string[]>()

  constructor(
    private readonly deps: {
      db: ScoreDb
      env: () => Record<string, string>
      /** Test seam: how long one check may take. */
      checkMs?: number | undefined
    },
  ) {}

  private row(folder: string) {
    const value = this.deps.db.sqlite
      .prepare(
        'SELECT state, files, tried, notes, tried_at FROM folder_rule_tries WHERE folder = ?',
      )
      .get(folder)
    return value === undefined ? null : Row.parse(value)
  }

  read(given: string): FolderRules {
    const folder = realOf(given)
    const checks = checksOf(folder, this.deps.env())
    const row = this.row(folder)
    const none = checks.unreadable === null && !checks.before.length && !checks.untried.length
    const changed = row ? changedFiles(row.files, checks.files) : []
    const others = row?.state === 'passed' ? (this.others.get(folder) ?? []) : []
    const state = (): FolderRules['state'] => {
      if (row === null) return 'new'
      // There were some: "none" would say that all is well.
      if (none && row.state !== 'none') return 'gone'
      return changed.length > 0 || others.length > 0 ? 'changed' : row.state
    }
    return {
      ...{ folder, state: state(), triedAt: row?.tried_at ?? null },
      instructions: checks.instructions,
      before: [...new Set([...checks.before.map(({ name }) => name), ...checks.untried])],
      after: checks.after,
      changed: [...changed, ...others.map((command) => `the answer to “${command}”`)],
      ...{ tried: (row?.tried ?? []).map(withoutForm), notes: row?.notes ?? [] },
      ...watchedOf(none ? {} : checks.files),
    }
  }

  /** The answers that a person has seen and long work may count on; null: none do. */
  approved(given: string): Tried[] | null {
    const row = this.row(realOf(given))
    return row?.state === 'passed' ? row.tried : null
  }

  /** The files of now, as a try would keep them. */
  files(given: string): Record<string, string> {
    const folder = realOf(given)
    const { files } = checksOf(folder, this.deps.env())
    const was = this.row(folder)?.files ?? {}
    return Object.fromEntries(
      Object.entries(files).map(([name, at]) => [name, was[name] === WRITTEN ? WRITTEN : at]),
    )
  }

  /** What isn't as it was when a person saw it work, here or in the folder this one is a copy of. Nothing is run for it. */
  changedFrom(folder: string, copyOf: string | null): string[] {
    const own = this.row(folder)
    if (own) return changedFiles(own.files, this.files(folder))
    const source = copyOf === null ? null : this.row(realOf(copyOf))
    if (!source || source.state === 'failed') return []
    return newInCopy(source.files, this.files(folder), realOf(copyOf!))
  }

  /** A person's press: what comes out counts from now on. Checks that are gone aren't an answer. */
  async try(given: string): Promise<FolderRules> {
    const folder = realOf(given)
    const look = (await this.look(folder))!
    if (this.read(folder).state !== 'gone') this.keep(folder, look)
    return this.read(folder)
  }

  /**
   * Tries them and keeps nothing. Who comes meanwhile with the same question gets the same answer. Null: the signal came, at once;
   * what was started ends with the last one who waits for it. `seen`: only one of each kind, to compare with these.
   */
  async look(
    given: string,
    { seen = null, signal }: { seen?: readonly Tried[] | null; signal?: AbortSignal } = {},
  ): Promise<Look | null> {
    if (signal?.aborted) return null
    const folder = realOf(given)
    const key = JSON.stringify([folder, seen])
    let one = this.looking.get(key)
    if (!one) {
      const stop = new AbortController()
      const look = this.make(folder, seen, stop.signal).finally(() => {
        if (this.looking.get(key)?.stop === stop) this.looking.delete(key)
      })
      this.looking.set(key, (one = { look, waiting: 0, stop }))
    }
    const { look, stop } = one
    one.waiting += 1
    let left = () => {}
    const gone = new Promise<null>((resolve) => {
      left = () => resolve(null)
      signal?.addEventListener('abort', left)
    })
    try {
      return await Promise.race([look, gone])
    } finally {
      signal?.removeEventListener('abort', left)
      one.waiting -= 1
      if (one.waiting === 0 && signal?.aborted) {
        this.looking.delete(key)
        stop.abort()
        look.catch(() => undefined)
      }
    }
  }

  /** What a long turn has found out; nothing: they answer as they did. */
  differ(folder: string, commands: string[]): void {
    if (commands.length > 0) this.others.set(folder, commands)
    else this.others.delete(folder)
  }

  private async make(
    folder: string,
    seen: readonly Tried[] | null,
    signal: AbortSignal,
  ): Promise<Look> {
    const env = this.deps.env()
    const written = new Set(
      Object.entries(this.row(folder)?.files ?? {}).flatMap(([name, at]) => at === WRITTEN ? [name] : []), // prettier-ignore
    )
    const once = async () => {
      // Read before the try: a file that changes meanwhile makes it count for nothing.
      const { files, ...checks } = checksOf(folder, env)
      const result = await tryChecks(
        { ...checks, files },
        { folder, env, checkMs: this.deps.checkMs, seen, signal },
      )
      const after = checksOf(folder, env).files
      return { files, result, moved: changedFiles(files, after).filter((one) => !written.has(one)) }
    }
    let { files, result, moved } = await once()
    if (
      moved.length > 0 &&
      moved.every((name) => NOTES.test(name) && !name.startsWith('.claude/settings'))
    ) {
      // Perhaps the checks write it themselves: then it changes each time they are asked, and can't be watched.
      const first = moved
      ;({ files, result, moved } = await once())
      const own = moved.filter((name) => first.includes(name))
      for (const name of own) written.add(name)
      moved = moved.filter((name) => !written.has(name))
    }
    const own = [...written].filter((name) => name in files)
    if (own.length > 0)
      result.notes.push(`Score doesn’t watch ${own.join(', ')}: the checks write there themselves.`)
    return { ...result, files: { ...files, ...Object.fromEntries(own.map((name) => [name, WRITTEN])) }, moved } // prettier-ignore
  }

  keep(folder: string, { state, files, tried, notes }: Look): void {
    this.differ(folder, [])
    this.deps.db.tx((sqlite) => this.write(sqlite, folder, { state, files, tried, notes }))
  }

  /** Only in the write that switches long work on, after the password: from now on this folder is one without checks. */
  goOnWithout(sqlite: DatabaseSync, given: string): void {
    const folder = realOf(given)
    if (this.read(folder).state !== 'gone') return
    const { files } = checksOf(folder, this.deps.env())
    const notes = ['The checks this folder had are gone.']
    this.write(sqlite, folder, { state: 'none', files, tried: [], notes })
  }

  private write(
    sqlite: DatabaseSync,
    folder: string,
    { state, files, tried, notes }: Omit<Look, 'moved'>,
  ): void {
    sqlite
      .prepare(
        `INSERT INTO folder_rule_tries (folder, state, files, tried, notes, tried_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (folder) DO UPDATE SET state = excluded.state, files = excluded.files, tried = excluded.tried,
           notes = excluded.notes, tried_at = excluded.tried_at`,
      )
      .run(
        ...([folder, state, JSON.stringify(files)] as const),
        ...([JSON.stringify(tried), JSON.stringify(notes), new Date().toISOString()] as const),
      )
  }
}
