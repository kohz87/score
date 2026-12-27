import type { KnowledgeAccess, KnowledgeAuthor } from '@score/contract'
import { tagsOfFrontmatter } from '@score/contract'
import { HttpError } from '../errors.ts'
import { readHidden, type HiddenNotes } from './hidden-notes.ts'
import { changeTags } from './note-tags.ts'
import { prepareNoteContent } from './note-images.ts'
import { etagOf, hashContent, parseNote, parseNotePath, parseVaultPath } from './note.ts'
import { chooseRight, readRights } from './rights.ts'
import type { HistoryOutcome, SavedBy } from './vault-types.ts'
import type { VaultRuntime } from './vault-runtime.ts'

/** The properties of a note that Score's page changes: its tags, and what agents may do with it. */
export const propertyMethods = {
  /** What agents may do with this note or file (while Knowledge is on for them). */
  access(this: VaultRuntime, rel: string, agentId?: string): KnowledgeAccess {
    return this.options.db.read((sqlite) => readRights(sqlite, agentId).of(rel))
  },

  /** What agents don't see, as it is now. */
  hidden(this: VaultRuntime, agentId?: string): HiddenNotes {
    return this.options.db.read((sqlite) => readHidden(sqlite, agentId))
  },

  /** Owner only. */
  setAccess(this: VaultRuntime, input: string, access: KnowledgeAccess): Promise<void> {
    return this.serial(async () => {
      const rel = parseVaultPath(input).join('/')
      const known =
        this.docs.isDocument(rel) ||
        this.options.db.read((sqlite) => this.noteRow(sqlite, rel)) !== undefined
      if (this.inMemory(rel))
        throw new HttpError(
          409,
          'memory_folder',
          'Only you and the agent see its memory. Move the note to another folder to share it.',
        )
      if (!known) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
      this.options.db.tx((sqlite) => chooseRight(sqlite, rel, access))
      await this.publish({ path: rel, kind: 'written', to: null, by: 'you' })
    })
  },

  /**
   * Adds and removes tags on the note as it is now: nothing somebody wrote in between is overwritten, so no etag is
   * asked for. Only the `tags` lines of the frontmatter change.
   */
  tagNote(
    this: VaultRuntime,
    input: string,
    change: { add: readonly string[]; remove: readonly string[] },
    author: KnowledgeAuthor = 'you',
    /** Throws when the author may not write any more. */
    assertStill?: () => void,
    { writer }: SavedBy = {},
  ): Promise<{ etag: string; path: string; tags: string[] } & HistoryOutcome> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      const { abs, stat } = await this.lookup(rel.split('/'))
      if (!stat?.isFile()) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
      const raw = await this.readRaw(abs, stat)
      const content = changeTags(raw, change)
      const hash = hashContent(content)
      const tags = tagsOfFrontmatter(parseNote(content).frontmatter)
      if (this.inMemory(rel) && content !== raw) {
        const saved = await this.save({ rel, content, current: raw, author, assertStill, writer }, null) // prettier-ignore
        return { ...saved, tags }
      }
      if (content !== raw) {
        prepareNoteContent(content)
        await this.commitOutside()
        await this.assertClean(abs)
        await this.atomicWrite(abs, content, { hash: hashContent(raw), assertStill })
      } else assertStill?.()
      const history = await this.commit([rel], `Update ${rel}`, author, rel, writer)
      if (content !== raw) {
        await this.indexFile(rel, author)
        await this.publish({ path: rel, kind: 'written', to: null, by: author })
      }
      return { etag: etagOf(hash), path: rel, tags, ...history }
    })
  },
}

export type PropertyMethods = typeof propertyMethods
