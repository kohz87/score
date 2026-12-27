import type { KnowledgeAccess, KnowledgeAuthor } from '@score/contract'
import { HttpError } from '../errors.ts'
import { bytesAt, deletedByScore, hadBytes, hadMove, wayOf, type TextsWay } from './git-deleted.ts'
import { versionText } from './memory/versions.ts'
import { etagOf, hashContent, MAX_NOTE_BYTES, parseNotePath } from './note.ts'
import { knownSince, readRights, rightForNew, rightForOld } from './rights.ts'
import type { NoteGuard } from './vault-types.ts'
import type { VaultRuntime } from './vault-runtime.ts'

// Texts that come back: an older version, or a note that was deleted. **What agents may not see stays so:** the right belongs to a
// place, but it is the text that is hidden, so its place is as strict as any that the text had, before the file is there. The bytes
// come back as they were. What a text had before migration 0163 nobody wrote down. From a phone it is hidden then, for a phone never
// opens anything. On the web, where a person has the text before them and the switch beside it, it takes the right of now when it was
// one note all the time. **So one case is open there:** a text that was hidden, cleaned and opened again, all before that migration.

const tooLarge = () => new HttpError(413, 'payload_too_large', 'That version is too large.')
const noVersion = () => new HttpError(404, 'not_found', 'Couldn’t find that version.')

/** Something that is written at a place, and how it is undone when the file didn't get there. */
interface Taking {
  rel: string
  bytes: string | Buffer
  /** Changes the right of the place; the answer puts it back. */
  right(): () => void
  write(): Promise<void>
}

export const restoreMethods = {
  /** The right first, then the file. When the file didn't get there the right is as it was; in doubt it stays as strict. */
  async takingPlace(this: VaultRuntime, { rel, bytes, right, write }: Taking): Promise<void> {
    const putBack = right()
    try {
      await write()
    } catch (error) {
      const { abs, stat } = await this.lookup(rel.split('/'))
      const now = await this.currentHashes(abs)
      if (!stat || (now[0] !== null && !now.includes(hashContent(bytes)))) putBack()
      throw error
    }
  },

  /** A new file at a place where nothing stands: a hidden place stays hidden. */
  newPlace(
    this: VaultRuntime,
    rel: string,
    bytes: string | Buffer,
    write: () => Promise<void>,
    access?: KnowledgeAccess,
  ): Promise<void> {
    const right = () => rightForNew(this.options.db, rel, access)
    return this.takingPlace({ rel, bytes, right, write })
  },

  /** Whether agents may see what stands here, or stood here last. */
  isOpen(this: VaultRuntime, rel: string): boolean {
    return this.options.db.read((sqlite) => readRights(sqlite).of(rel)) !== 'none'
  },

  /**
   * What a new note may be at most, whose text came from this one: hidden when that is or was. One that is gone counts as it was when
   * Score deleted it and wrote down all since; else it is hidden, for its text may stand elsewhere.
   */
  async rightOfSource(this: VaultRuntime, input: string): Promise<KnowledgeAccess> {
    try {
      const rel = parseNotePath(input)
      const { stat } = await this.lookup(rel.split('/'))
      const known = (since: string | null) =>
        this.options.db.read((sqlite) => knownSince(sqlite, [rel], since))
      const { access } = known(null)
      if (stat?.isFile()) return access
      const at = stat ? null : await deletedByScore(this.git, rel)
      return at !== null && known(at).isSure ? access : 'none'
    } catch (error) {
      if (error instanceof HttpError) return 'none'
      throw error
    }
  },

  /**
   * The strictest right that a text had since it was that of the note. `onWeb`: where that isn't written down it is what is known of
   * it, when Git shows one note all the time, up to the one that stands here or that Score deleted (`isGone`).
   */
  rightOfText(
    this: VaultRuntime,
    way: TextsWay,
    { onWeb, isGone }: { onWeb: boolean; isGone: boolean },
  ): KnowledgeAccess {
    const since = way.isTimed ? (way.ended ?? new Date().toISOString()) : null
    const { access, isSure } = this.options.db.read((sqlite) =>
      knownSince(sqlite, way.places, since),
    )
    const isOneNote = way.isUnbroken && way.isDeleted === isGone
    return (isSure && way.isKnown) || (onWeb && isOneNote) ? access : 'none'
  },

  /** A version of a note outside of Memory with the right it had. Null: there is none. The caller holds the lock. */
  async oldVersion(
    this: VaultRuntime,
    rel: string,
    commit: string,
    where: { onWeb: boolean; isGone: boolean },
  ): Promise<{ bytes: string | Buffer; access: KnowledgeAccess } | null> {
    // From the time it was memory: only one agent could read it.
    const own = this.options.db.read((sqlite) => versionText(sqlite, rel, commit))
    if (own !== null) return { bytes: own, access: 'none' }
    const found = await this.git.version(rel, commit)
    if (!found) return null
    const way = await wayOf(this.git, rel, found.commit, found.path)
    return { bytes: found.bytes, access: this.rightOfText(way, where) }
  },

  /** Writes the version at `commit` back as a new commit (history is never rewritten). */
  async restoreNote(
    this: VaultRuntime,
    input: string,
    commit: string,
    author: KnowledgeAuthor = 'you',
    /** From a phone. */
    guard?: NoteGuard,
  ): Promise<{ etag: string; path: string; nowHidden: boolean }> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      const memory = this.inMemory(rel)
      const memoryText = memory ? await this.rawVersion(rel, commit) : null
      const where = {
        onWeb: guard === undefined,
        isGone: !(await this.lookup(rel.split('/'))).stat,
      }
      const old = memory ? null : await this.oldVersion(rel, commit, where)
      const bytes = memoryText ?? old?.bytes
      if (bytes === undefined) throw noVersion()
      if (Buffer.byteLength(bytes) > MAX_NOTE_BYTES) throw tooLarge()
      const { abs: now, stat } = await this.lookup(rel.split('/'))
      if (stat && !stat.isFile()) throw new HttpError(400, 'not_a_note', 'That isn’t a note.')
      if (guard) await this.assertAsSeen(now, guard)
      const { assertStill } = guard ?? {}
      if (memoryText !== null) {
        const [content, current] = [memoryText, stat ? await this.readRaw(now, stat) : null]
        const by = { author, apart: true, assertStill }
        return { ...(await this.save({ rel, content, current, ...by }, null)), nowHidden: false }
      }
      await this.commitOutside()
      const abs = await this.prepareParent(rel)
      let expect: { hash: string | null; assertStill?: (() => void) | undefined } | undefined
      if (guard) {
        expect = { hash: stat ? hashContent(await this.readRaw(now, stat)) : null, assertStill }
        await this.assertAsSeen(now, guard)
      }
      const wasOpen = this.isOpen(rel)
      await this.takingPlace({
        ...{ rel, bytes },
        right: () => rightForOld(this.options.db, rel, old!.access),
        write: () => this.atomicWrite(abs, bytes, expect),
      })
      return this.afterRestore(rel, commit, author, wasOpen)
    })
  },

  /** Writes a deleted note as that commit has it, where nothing stands now. */
  bringBack(
    this: VaultRuntime,
    input: string,
    commit: string,
    author: KnowledgeAuthor,
    guard: NoteGuard,
  ): Promise<{ path: string; etag: string; nowHidden: boolean }> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      const bytes = this.inMemory(rel) ? null : await bytesAt(this.git, rel, commit)
      if (bytes === null) throw noVersion()
      if (bytes.length > MAX_NOTE_BYTES) throw tooLarge()
      if ((await this.lookup(rel.split('/'))).stat)
        throw new HttpError(409, 'exists', 'A note with that name already exists.')
      await this.commitOutside()
      const way = await wayOf(this.git, rel, commit)
      const access = this.rightOfText(way, { onWeb: false, isGone: true })
      const wasOpen = this.isOpen(rel)
      guard.assertStill?.()
      const abs = await this.prepareParent(rel)
      await this.takingPlace({
        ...{ rel, bytes },
        right: () => rightForOld(this.options.db, rel, access),
        write: () => this.atomicWrite(abs, bytes, { hash: null, assertStill: guard.assertStill }),
      })
      return this.afterRestore(rel, commit, author, wasOpen)
    })
  },

  async afterRestore(
    this: VaultRuntime,
    rel: string,
    commit: string,
    author: KnowledgeAuthor,
    wasOpen: boolean,
  ): Promise<{ etag: string; path: string; nowHidden: boolean }> {
    await this.commit([rel], `Restore ${rel} to ${commit.slice(0, 7)}`, author)
    const { hash } = await this.indexFile(rel, author)
    await this.publish({ path: rel, kind: 'restored', to: null, by: author })
    return { etag: etagOf(hash), path: rel, nowHidden: wasOpen && !this.isOpen(rel) }
  },

  // For what a phone began and never heard the end of (`Begun`): whether it happened since then, though the note may have been changed,
  // moved or deleted after that. Where Git can't say, only the very bytes in the file count: a second note is better than a lost text.

  wasWritten(
    this: VaultRuntime,
    input: string,
    bytes: string | Buffer,
    since: string,
  ): Promise<boolean> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      const { abs, stat } = await this.lookup(rel.split('/'))
      const text = Buffer.from(bytes)
      if (stat?.isFile() && (await this.readContainedBuffer(abs)).equals(text)) return true
      return hadBytes(this.git, rel, text, since)
    })
  },
  async wasBroughtBack(
    this: VaultRuntime,
    input: string,
    commit: string,
    since: string,
  ): Promise<boolean> {
    const bytes = await bytesAt(this.git, parseNotePath(input), commit)
    return bytes !== null && this.wasWritten(input, bytes, since)
  },
  /** `etag`: of the note as it was; a link in it to itself is written anew. */
  async wasMoved(
    this: VaultRuntime,
    [from, to]: readonly [string, string],
    etag: string,
    since: string,
  ): Promise<boolean> {
    const etagAt = (rel: string) =>
      this.noteFile(rel).then(
        (file) => file.etag,
        () => null,
      )
    const [left, now] = [await etagAt(from), await etagAt(to)]
    if (left !== null || now === null) return false
    return now === etag || this.serial(() => hadMove(this.git, from, to, since))
  },
}

export type RestoreMethods = typeof restoreMethods
