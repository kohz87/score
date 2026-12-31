import fs from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { KnowledgeAuthor, MemoryKept } from '@score/contract'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { hashContent, parseNotePath } from '../note.ts'
import type { NoteGuard } from '../vault-types.ts'
import type { VaultRuntime } from '../vault-runtime.ts'
import { holdsOlder } from './git-look.ts'
import { factsOf, hashOfFact, saysFact, withoutFact } from './lines.ts'
import { readerOf } from './places.ts'
import {
  dropIfOnlyGone,
  dropVersions,
  isPersonsLine,
  newestId,
  scrubFact,
  versionsOf,
  type MemoryVersion,
} from './versions.ts'

// Forgetting takes a text out of everything Score has (RT.U2-13): first a row that says what is meant, then the file, then the
// versions, the index and the step in the chat in one transaction, which ends the row. A stop in between only delays it. The row
// holds no text, and names the file and the versions of that moment, so whatever comes later at the same place is safe. Git is
// never changed: the person hears before they answer when it has an older copy.

const ForgetRow = z.object({
  id: z.int(),
  path: z.string(),
  line_hash: z.string().nullable(),
  file_hash: z.string(),
  up_to: z.int(),
  file_done: z.int(),
})
type Forget = z.infer<typeof ForgetRow>

const notGone = (what: string) =>
  new HttpError(
    409,
    'not_forgotten',
    `Score couldn’t take ${what} out for good: somebody may have written it again just now. Look at the note, and forget it once more.`,
  )

/** The agents whose chats may hold the step that wrote one of these. */
function writersOf(sqlite: DatabaseSync, rel: string, versions: readonly MemoryVersion[]) {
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

  /** What is kept of a note, for the question before it is forgotten or moved. */
  memoryKept(this: VaultRuntime, input: string): Promise<MemoryKept> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      const { abs, stat } = await this.lookup(rel.split('/'))
      if (!stat?.isFile()) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
      const raw = await this.readRaw(abs, stat)
      await this.completeHistory(rel).catch(() => undefined)
      const versions = this.options.db.read((sqlite) => versionsOf(sqlite, rel))
      const texts = [raw, ...versions.map(({ text }) => text)]
      const now = new Set(factsOf(raw))
      const places = versions.flatMap(({ git_path }) => (git_path === null ? [] : [git_path]))
      return {
        path: rel,
        git: await holdsOlder(this.git, [...new Set([rel, ...places])], texts),
        tracked: (await this.git.trackedOf([rel]).catch(() => new Set())).size > 0,
        // Those of now in their order, then what only older versions say.
        lines: !this.inMemory(rel)
          ? []
          : [...new Set(texts.flatMap(factsOf))].map((text) => ({
              ...{ id: hashOfFact(text), text, now: now.has(text) },
            })),
      }
    })
  },

  /** The whole note. */
  forgetNote(this: VaultRuntime, input: string, guard: NoteGuard = {}): Promise<void> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      if (!this.inMemory(rel)) throw new HttpError(400, 'bad_request', 'This note isn’t in memory.')
      await this.beginForget(rel, null, 'you', guard)
    })
  },

  /** One fact, for good, also when only an older version says it. `hash`: `hashOfFact`. False when the note never said it. */
  forgetFact(
    this: VaultRuntime,
    input: string,
    hash: string,
    guard: NoteGuard = {},
  ): Promise<boolean> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      if (!this.inMemory(rel)) return false
      return this.beginForget(rel, hash, 'you', guard)
    })
  },

  /**
   * An agent takes a line out of its note. Its own line is forgotten for good; one that a person wrote stays as an older version,
   * and History says who took it out.
   */
  agentForgets(
    this: VaultRuntime,
    rel: string,
    hash: string,
    author: KnowledgeAuthor,
    assertStill: () => void,
    /** A line of the person isn't touched, only told of. */
    { keepPersons = false } = {},
  ): Promise<'forgotten' | 'kept' | 'missing' | 'persons'> {
    return this.serial(async () => {
      const { abs, stat } = await this.lookup(rel.split('/'))
      if (!this.inMemory(rel) || !stat?.isFile()) return 'missing'
      const raw = await this.readRaw(abs, stat)
      if (!saysFact(raw, hash)) return 'missing'
      await this.completeHistory(rel)
      this.keepNow(rel, raw)
      if (this.options.db.read((sqlite) => isPersonsLine(sqlite, rel, hash))) {
        if (keepPersons) return 'persons'
        const content = withoutFact(raw, hash)
        await this.save({ rel, content, current: raw, author, assertStill }, null)
        return 'kept'
      }
      return (await this.beginForget(rel, hash, author, { assertStill })) ? 'forgotten' : 'missing'
    })
  },

  /** What another program wrote since the last look is a version too, or forgetting would not know what it said. */
  keepNow(this: VaultRuntime, rel: string, raw: string): void {
    this.options.db.tx((sqlite) => this.keepMemory(sqlite, rel, hashContent(raw), raw, 'outside'))
  },

  async beginForget(
    this: VaultRuntime,
    rel: string,
    hash: string | null,
    author: KnowledgeAuthor = 'you',
    guard: NoteGuard = {},
  ): Promise<boolean> {
    const { abs, stat } = await this.lookup(rel.split('/'))
    if (!stat?.isFile()) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
    const raw = await this.readRaw(abs, stat)
    await this.completeHistory(rel)
    if (hash !== null && saysFact(raw, hash)) {
      await this.assertClean(abs)
      // Before anything is written: a line that this can't take out isn't forgotten.
      if (saysFact(withoutFact(raw, hash), hash)) throw notGone('this line')
    }
    await this.assertAsSeen(abs, guard)
    this.keepNow(rel, raw)
    const row = this.options.db.durableTx((sqlite) => {
      const says = ({ text }: { text: string }) => saysFact(text, hash!)
      if (hash !== null && !says({ text: raw }) && !versionsOf(sqlite, rel).some(says)) return null
      const { lastInsertRowid } = sqlite
        .prepare(
          'INSERT INTO memory_forgets (path, line_hash, file_hash, up_to) VALUES (?, ?, ?, ?)',
        )
        .run(rel, hash, hashContent(raw), newestId(sqlite))
      return ForgetRow.parse(
        sqlite.prepare('SELECT * FROM memory_forgets WHERE id = ?').get(lastInsertRowid),
      )
    })
    if (row === null) return false
    try {
      await this.forgetInFile(row, guard.assertStill)
    } catch (error) {
      // Nothing is forgotten then, and the person hears so: a row left behind would do it at a moment nobody expects.
      this.options.db.tx((sqlite) =>
        sqlite.prepare('DELETE FROM memory_forgets WHERE id = ?').run(row.id),
      )
      throw error
    }
    await this.forgetInScore(row, author)
    await this.assertForgotten(rel, hash)
    return true
  },

  /** "Forgotten" is a promise, so it is looked at: the file, every version and the search. */
  async assertForgotten(this: VaultRuntime, rel: string, hash: string | null): Promise<void> {
    const { abs, stat } = await this.lookup(rel.split('/'))
    if (hash === null) {
      if (stat) throw notGone('this note')
      return
    }
    const texts = this.options.db.read((sqlite) => [
      ...versionsOf(sqlite, rel).map(({ text }) => text),
      ...z
        .array(z.object({ body: z.string() }))
        .parse(sqlite.prepare('SELECT body FROM knowledge_fts WHERE path = ?').all(rel))
        .map(({ body }) => body),
    ])
    if (stat?.isFile()) texts.push(await this.readRaw(abs, stat))
    if (texts.some((text) => saysFact(text, hash))) throw notGone('this line')
  },

  /** What a stop left open. What still fails waits for the next round. */
  async finishForgets(this: VaultRuntime): Promise<void> {
    const rows = this.options.db.read((sqlite) =>
      z.array(ForgetRow).parse(sqlite.prepare('SELECT * FROM memory_forgets ORDER BY id').all()),
    )
    for (const row of rows)
      try {
        if (row.file_done === 0) await this.forgetInFile(row)
        await this.forgetInScore(row)
      } catch (error) {
        this.options.log?.warn({ err: error, path: row.path }, 'Couldn’t finish forgetting a note')
      }
  },

  /** Only the file that was meant: another one at its place, or a changed one, stays as it is. */
  async forgetInFile(this: VaultRuntime, row: Forget, assertStill?: () => void): Promise<void> {
    const { path: rel, line_hash: hash } = row
    const { abs, stat } = await this.lookup(rel.split('/'))
    assertStill?.()
    if (stat?.isFile()) {
      const raw = await this.readRaw(abs, stat)
      if (hashContent(raw) === row.file_hash) {
        const next = hash === null ? null : withoutFact(raw, hash)
        const expect = { hash: row.file_hash, assertStill }
        if (next === null) await fs.unlink(abs)
        else if (next !== raw) await this.atomicWrite(abs, next, expect, true)
      }
    }
    this.options.db.tx((sqlite) =>
      sqlite.prepare('UPDATE memory_forgets SET file_done = 1 WHERE id = ?').run(row.id),
    )
  },

  /** The database's part, all or nothing, with the end of the row. */
  async forgetInScore(
    this: VaultRuntime,
    row: Forget,
    author: KnowledgeAuthor = 'you',
  ): Promise<void> {
    const { path: rel, line_hash: hash, up_to: upTo } = row
    const { stat } = await this.lookup(rel.split('/'))
    await this.inWrite((sqlite) => {
      const all = versionsOf(sqlite, rel)
      const old = all.filter(({ id }) => id <= upTo)
      // Written again since: that is another fact, in another step.
      const again = new Set(all.filter(({ id }) => id > upTo).flatMap(({ text }) => factsOf(text)))
      const facts = new Set(old.flatMap(({ text }) => factsOf(text)))
      const gone = (fact: string) =>
        !again.has(fact) && facts.has(fact) && (hash === null || hashOfFact(fact) === hash)
      const drafts = writersOf(sqlite, rel, old).flatMap(
        (agentId) => this.options.blank?.(sqlite, agentId, gone) ?? [],
      )
      if (hash === null) dropVersions(sqlite, rel, upTo)
      else scrubFact(sqlite, rel, hash, upTo)
      if (!stat) {
        // Without a version of it there is nothing to say that the file is gone.
        this.remove(sqlite, rel)
        // What somebody wrote there since, and took away again, still waits to be brought back.
        if (hash === null) dropIfOnlyGone(sqlite, rel)
        this.relink(sqlite)
      }
      sqlite.prepare('DELETE FROM memory_forgets WHERE id = ?').run(row.id)
      return drafts
    })
    if (stat?.isFile()) await this.indexFile(rel, hash === null ? null : author)
    // What was deleted would else stand in the log of the database until it is written over.
    this.options.db.sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    // Git tracks a note from before it was memory: the file it has now goes on as it is, its older commits stay.
    await this.commit([rel], `${stat ? 'Update' : 'Delete'} ${rel}`, author)
    const kind = stat ? 'written' : 'deleted'
    await this.publish({ path: rel, kind, to: null, by: author })
  },
}

export type ForgetMethods = typeof forgetMethods
