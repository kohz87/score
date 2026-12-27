import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { tagsOfFrontmatter } from '@score/contract'
import type { KnowledgeCommit, KnowledgeInfo, KnowledgeNote, KnowledgeTree } from '@score/contract'
import { authorFromColumn, dateOf, etagOf, hashContent, parseNote, parseNotePath } from './note.ts'
import { HttpError } from '../errors.ts'
import { allFolders, claimMissing } from './memory/places.ts'
import { historyOf, versionText } from './memory/versions.ts'
import { readAgentAccess, readRights } from './rights.ts'
import type { VaultRuntime } from './vault-runtime.ts'

function tagsByPath(sqlite: DatabaseSync): Map<string, string[]> {
  const tags = new Map<string, string[]>()
  for (const row of sqlite
    .prepare('SELECT path, tag FROM knowledge_tags ORDER BY path, position')
    .iterate()) {
    const { path, tag } = z.object({ path: z.string(), tag: z.string() }).parse(row)
    const own = tags.get(path)
    if (own) own.push(tag)
    else tags.set(path, [tag])
  }
  return tags
}

export const readMethods = {
  // ---- reads -------------------------------------------------------------------------------------------------

  agentAccess(this: VaultRuntime): boolean {
    return this.options.db.read(readAgentAccess)
  },

  /** Settings › Knowledge: "Save compacted summaries as memory notes". */
  memoryNotes(this: VaultRuntime): boolean {
    const row = this.options.db.read((sqlite) =>
      sqlite.prepare('SELECT memory_notes FROM knowledge_settings WHERE id = 1').get(),
    )
    return z.object({ memory_notes: z.number() }).parse(row).memory_notes === 1
  },

  setMemoryNotes(this: VaultRuntime, value: boolean): KnowledgeInfo {
    this.options.db.tx((sqlite) =>
      sqlite
        .prepare('UPDATE knowledge_settings SET memory_notes = ? WHERE id = 1')
        .run(value ? 1 : 0),
    )
    return this.info()
  },

  setAgentAccess(this: VaultRuntime, value: boolean): KnowledgeInfo {
    this.options.db.tx((sqlite) =>
      sqlite
        .prepare('UPDATE knowledge_settings SET agent_access = ? WHERE id = 1')
        .run(value ? 1 : 0),
    )
    return this.info()
  },

  info(this: VaultRuntime): KnowledgeInfo {
    const count = this.options.db.read(
      (sqlite) =>
        z
          .object({ count: z.number() })
          .parse(sqlite.prepare('SELECT COUNT(*) AS count FROM knowledge_notes').get()).count,
    )
    const documents = this.docs.stats()
    return {
      vault: this.root,
      notes: count,
      gitAvailable: this.git.available,
      agentAccess: this.agentAccess(),
      memoryNotes: this.memoryNotes(),
      documents: documents.documents,
      documentBytes: documents.bytes,
      moveIssue: this.issue,
    }
  },

  async tree(this: VaultRuntime): Promise<KnowledgeTree> {
    const { folders } = await this.walk()
    this.options.db.tx((sqlite) => claimMissing(sqlite, this.root))
    const { notes, rights, tags, memory } = this.options.db.read((sqlite) => ({
      notes: this.noteRows(sqlite),
      rights: readRights(sqlite),
      tags: tagsByPath(sqlite),
      memory: allFolders(sqlite),
    }))
    return {
      memory,
      folders,
      documents: this.docs.list(),
      notes: notes.map((row) => ({
        path: row.path,
        title: row.title,
        mtime: dateOf(row.mtime_ms),
        lastAuthor: authorFromColumn(row.last_author),
        tags: tags.get(row.path) ?? [],
        access: rights.of(row.path),
      })),
    }
  },

  async readNote(this: VaultRuntime, input: string): Promise<KnowledgeNote> {
    const rel = parseNotePath(input)
    const { abs, stat } = await this.lookup(rel.split('/'))
    if (!stat) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
    let raw = await this.readRaw(abs, stat)
    let hash = hashContent(raw)
    let mtimeMs = stat.mtimeMs
    let row = this.options.db.read((sqlite) => this.noteRow(sqlite, rel))
    if (row?.hash !== hash) {
      // The file changed (or appeared) behind the scanner's back: index it now, and answer from the very version
      // that was indexed, so body, etag, title, links and author always belong together.
      const indexed = await this.serial(async () => {
        // A note nobody knows yet may be one that was moved here outside Score: the scan finds both ends, and its right.
        if (!row) await this.scan(true)
        const result = await this.indexFile(rel, 'outside')
        await this.publish({ path: rel, kind: 'written', to: null, by: 'outside' })
        return result
      })
      ;({ raw, hash, mtimeMs } = indexed)
      row = this.options.db.read((sqlite) => this.noteRow(sqlite, rel))
    }
    if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
    const parsed = parseNote(raw)
    const { links, backlinks, access } = this.options.db.read((sqlite) => ({
      access: readRights(sqlite).of(rel),
      links: sqlite
        .prepare(
          'SELECT to_target, to_path FROM knowledge_links WHERE from_path = ? ORDER BY rowid',
        )
        .all(rel)
        .map((item) =>
          z.object({ to_target: z.string(), to_path: z.string().nullable() }).parse(item),
        )
        .map((item) => ({ target: item.to_target, path: item.to_path })),
      backlinks: sqlite
        .prepare(
          `SELECT DISTINCT n.path, n.title FROM knowledge_links l JOIN knowledge_notes n ON n.path = l.from_path
           WHERE l.to_path = ? AND l.from_path != ? ORDER BY n.path`,
        )
        .all(rel, rel)
        .map((item) => z.object({ path: z.string(), title: z.string() }).parse(item)),
    }))
    return {
      path: rel,
      title: row.title,
      frontmatter: parsed.frontmatter,
      body: parsed.body,
      etag: etagOf(hash),
      mtime: dateOf(mtimeMs),
      links,
      backlinks,
      lastAuthor: authorFromColumn(row.last_author),
      tags: tagsOfFrontmatter(parsed.frontmatter),
      access,
      ...(await this.historyOf(rel)),
    }
  },

  async history(this: VaultRuntime, input: string): Promise<KnowledgeCommit[]> {
    const rel = parseNotePath(input)
    if (this.inMemory(rel)) {
      await this.serial(() => this.completeHistory(rel))
      return this.options.db.read((sqlite) => historyOf(sqlite, rel))
    }
    const items = await this.serial(() => this.git.history(rel))
    return this.withPrivate(rel, items)
  },

  /** The file as it was: from Git, or from the time it was memory. The caller holds the lock. */
  async rawVersion(this: VaultRuntime, rel: string, commit: string): Promise<string | null> {
    const own = this.options.db.read((sqlite) => versionText(sqlite, rel, commit))
    if (own !== null || this.inMemory(rel)) return own
    return (await this.git.version(rel, commit))?.bytes.toString('utf8') ?? null
  },

  async version(
    this: VaultRuntime,
    input: string,
    commit: string,
  ): Promise<{ commit: string; body: string }> {
    const rel = parseNotePath(input)
    const raw = await this.serial(() => this.rawVersion(rel, commit))
    if (raw === null) throw new HttpError(404, 'not_found', 'Couldn’t find that version.')
    return { commit, body: parseNote(raw).body }
  },
}

export type ReadMethods = typeof readMethods
