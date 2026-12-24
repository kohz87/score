import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { KnowledgeAuthor } from '@score/contract'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { hashContent, parseNotePath } from '../note.ts'
import type { VaultRuntime } from '../vault-runtime.ts'
import { blobOf, purgeFromGit, type GitText } from './git-purge.ts'
import { factsOf, hashOfFact, withoutFact } from './lines.ts'
import { isMemory, readerOf } from './places.ts'
import { dropVersions, scrubFact, versionsOf, type MemoryVersion } from './versions.ts'

// Forgetting takes a text out of everything (RT.U2-13): the versions, the index and the step in the chat in one transaction, then
// the file, then Git where the note was in it once. What is left to do is a row without any text, so a stop in between only
// delays it: the next start, and every full look at the folder, goes on.

const ForgetRow = z.object({
  id: z.int(),
  path: z.string(),
  line_hash: z.string().nullable(),
  in_git: z.string(),
})
const TextsSchema = z.array(z.object({ blob: z.string(), path: z.string().nullable() }))

/** Where Git may have these versions: at the place it was imported from, or, if somebody copied the file, by its words. */
const textsOf = (versions: readonly MemoryVersion[]): GitText[] =>
  versions.flatMap(({ git_blob, git_path, text }) => [
    ...(git_blob === null ? [] : [{ blob: git_blob, path: git_path }]),
    ...(text === '' ? [] : [{ blob: blobOf(text), path: null }]),
  ])

/** The agents whose chats may hold the step that wrote one of these. */
function writersOf(
  sqlite: DatabaseSync,
  rel: string,
  versions: readonly MemoryVersion[],
): string[] {
  const agents = new Set<string>()
  const reader = readerOf(sqlite, rel)
  if (reader !== null) agents.add(reader)
  for (const { run_id: run } of versions) {
    if (run === null) continue
    const row = sqlite.prepare('SELECT profile FROM runs WHERE id = ?').get(run)
    if (row) agents.add(z.object({ profile: z.string() }).parse(row).profile)
  }
  return [...agents]
}

export const forgetMethods = {
  /** One write of the database, with the events that tell the pages of it. */
  async inWrite(
    this: VaultRuntime,
    apply: (sqlite: DatabaseSync) => DomainEventDraft[],
  ): Promise<void> {
    if (this.options.write) await this.options.write(apply)
    else this.options.db.tx(apply)
  },

  /** The whole note. `inGit`: an older copy is still in Knowledge's Git history, and Score tries again. */
  forgetNote(this: VaultRuntime, input: string): Promise<{ path: string; inGit: boolean }> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      if (!isMemory(rel)) throw new HttpError(400, 'bad_request', 'This note isn’t in memory.')
      const { abs, stat } = await this.lookup(rel.split('/'))
      if (!stat?.isFile()) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
      const raw = await this.readRaw(abs, stat)
      await this.letGo(rel, raw, null, 'you')
      return { path: rel, inGit: !(await this.finishForgets()) }
    })
  },

  /** One fact. `hash`: `hashOfFact`. False when the note doesn't have it. */
  forgetFact(
    this: VaultRuntime,
    rel: string,
    hash: string,
    author: KnowledgeAuthor,
    assertStill?: () => void,
  ): Promise<boolean> {
    return this.serial(async () => {
      const { abs, stat } = await this.lookup(rel.split('/'))
      if (!isMemory(rel) || !stat?.isFile()) return false
      const raw = await this.readRaw(abs, stat)
      if (!factsOf(raw).some((fact) => hashOfFact(fact) === hash)) return false
      assertStill?.()
      await this.letGo(rel, raw, hash, author)
      await this.finishForgets()
      return true
    })
  },

  /** The database's part, all or nothing. After it nothing of Score says the text any more, and the rest is certain to come. */
  async letGo(
    this: VaultRuntime,
    rel: string,
    raw: string,
    hash: string | null,
    author: KnowledgeAuthor,
  ): Promise<void> {
    await this.inWrite((sqlite) => {
      const versions = versionsOf(sqlite, rel)
      const had = hash === null ? versions : scrubFact(sqlite, rel, hash)
      const facts = new Set([raw, ...versions.map(({ text }) => text)].flatMap(factsOf))
      const gone = (fact: string) => (hash === null ? facts.has(fact) : hashOfFact(fact) === hash)
      const drafts = writersOf(sqlite, rel, versions).flatMap(
        (agentId) => this.options.blank?.(sqlite, agentId, gone) ?? [],
      )
      if (hash === null) {
        dropVersions(sqlite, rel)
        this.remove(sqlite, rel)
      } else {
        const next = withoutFact(raw, hash)
        this.upsert(sqlite, rel, { mtimeMs: 0, size: 0, hash: hashContent(next) }, next, author)
      }
      const texts = [...textsOf(had), { blob: blobOf(raw), path: null }]
      sqlite
        .prepare('INSERT INTO memory_forgets (path, line_hash, in_git) VALUES (?, ?, ?)')
        .run(rel, hash, JSON.stringify(texts))
      return drafts
    })
  },

  /** Goes on with all that is open. True when nothing is left. */
  async finishForgets(this: VaultRuntime): Promise<boolean> {
    const rows = this.options.db.read((sqlite) =>
      z.array(ForgetRow).parse(sqlite.prepare('SELECT * FROM memory_forgets ORDER BY id').all()),
    )
    let done = true
    for (const row of rows)
      try {
        await this.finishForget(row)
        this.options.db.tx((sqlite) =>
          sqlite.prepare('DELETE FROM memory_forgets WHERE id = ?').run(row.id),
        )
      } catch (error) {
        done = false
        this.options.log?.warn({ err: error, path: row.path }, 'Couldn’t finish forgetting a note')
      }
    // What was deleted would else stand in the log of the database until it is written over.
    if (rows.length > 0) this.options.db.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    return done
  },

  async finishForget(this: VaultRuntime, row: z.infer<typeof ForgetRow>): Promise<void> {
    const { path: rel, line_hash: hash } = row
    const by: KnowledgeAuthor = 'you'
    const { abs, stat } = await this.lookup(rel.split('/'))
    if (stat?.isFile()) {
      if (hash === null) await fs.unlink(abs)
      else {
        const raw = await this.readRaw(abs, stat)
        const next = withoutFact(raw, hash)
        if (next !== raw) await this.atomicWrite(abs, next, { hash: hashContent(raw) }, true)
        await this.indexFile(rel, null)
      }
      const kind = hash === null ? 'deleted' : 'written'
      await this.publish({ path: rel, kind, to: null, by })
    }
    // Once more: a look at the folder may have read the file while it couldn't be changed.
    this.options.db.tx((sqlite) => {
      if (hash === null) {
        dropVersions(sqlite, rel)
        this.remove(sqlite, rel)
      } else scrubFact(sqlite, rel, hash)
      this.relink(sqlite)
    })
    if (!this.git.available) return
    await purgeFromGit(
      this.git,
      TextsSchema.parse(JSON.parse(row.in_git)),
      (at) => !isMemory(at) && existsSync(path.join(this.root, at)),
    )
  },
}

export type ForgetMethods = typeof forgetMethods
