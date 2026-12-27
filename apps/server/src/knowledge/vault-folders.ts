import fs from 'node:fs/promises'
import path from 'node:path'
import type { KnowledgeAuthor } from '@score/contract'
import { HttpError } from '../errors.ts'
import { isDocumentPath } from './doc-types.ts'
import { suffixed } from './knowledge-document-model.ts'
import { assertNoMemory } from './memory/places.ts'
import { parseVaultPath } from './note.ts'
import type { MoveSkipped } from './vault-types.ts'
import type { VaultRuntime } from './vault-runtime.ts'

interface LeftBehind {
  path: string
  reason: string
}

const leftAlone = (rel: string): LeftBehind => ({
  path: rel,
  reason: 'A hidden file or a link: Knowledge leaves it alone.',
})

const INBOX = 'Inbox'

export const folderMethods = {
  /** A new, empty folder (git does not track empty folders; the tree lists it from the disk). */
  async createFolder(this: VaultRuntime, input: string): Promise<{ path: string }> {
    const segments = parseVaultPath(input)
    if (segments.some((segment) => segment.startsWith('.')))
      throw new HttpError(400, 'bad_path', 'Hidden files and folders are not part of Knowledge.')
    assertNoMemory(this.options.db.sqlite, segments.join('/'))
    return this.serial(async () => {
      const { stat } = await this.lookup(segments)
      if (stat) throw new HttpError(409, 'exists', 'That name already exists.')
      await this.prepareParent(segments.join('/'))
      await fs.mkdir(path.join(this.root, ...segments))
      await this.publish({ path: segments.join('/'), kind: 'written', to: null, by: 'you' })
      return { path: segments.join('/') }
    })
  },

  /** Every file and folder under `folder` (paths relative to the vault), deepest folders first; hidden ones skipped. */
  async folderContents(
    this: VaultRuntime,
    folder: string,
  ): Promise<{ files: string[]; folders: string[]; unmanaged: string[] }> {
    const files: string[] = []
    const folders: string[] = []
    // Hidden entries and links are never followed or touched; they are reported, since they keep the folder (review).
    const unmanaged: string[] = []
    const walk = async (rel: string): Promise<void> => {
      for (const entry of await fs.readdir(path.join(this.root, ...rel.split('/')), {
        withFileTypes: true,
      })) {
        const child = `${rel}/${entry.name}`
        if (entry.name.startsWith('.')) unmanaged.push(child)
        else if (entry.isDirectory()) {
          await walk(child)
          folders.push(child)
        } else if (entry.isFile()) files.push(child)
        else unmanaged.push(child)
      }
    }
    await walk(folder)
    return { files, folders, unmanaged }
  },

  /** Removes the now-empty folders under `folder` (and `folder` itself), deepest first; a folder still in use stays. */
  async pruneFolders(this: VaultRuntime, folder: string, folders: string[]): Promise<void> {
    for (const rel of [...folders, folder]) {
      try {
        await fs.rmdir(path.join(this.root, ...rel.split('/')))
      } catch {
        // Not empty (something Score doesn't manage, or a file added meanwhile): it stays.
      }
    }
  },

  /**
   * Moves each note as `moveNote` moves one (crash-safe, its links rewritten) and each document as `docs.move`. Not one
   * transaction: every item is moved safely on its own, and what can't move stays where it is and is reported.
   */
  async moveFiles(
    this: VaultRuntime,
    items: { from: string; to: string | (() => Promise<string>) }[],
    unmanaged: string[],
    updateLinks: boolean,
    author: KnowledgeAuthor,
  ): Promise<{
    moved: { from: string; to: string }[]
    updatedNotes: number
    skipped: MoveSkipped[]
    leftBehind: LeftBehind[]
    /** One of them at least: agents could read it, and can't now. */
    nowHidden: boolean
  }> {
    const moved: { from: string; to: string }[] = []
    let [updatedNotes, nowHidden] = [0, false]
    const skipped: MoveSkipped[] = []
    const leftBehind = unmanaged.map(leftAlone)
    for (const { from, to: target } of items) {
      try {
        const note = /\.md$/i.test(from)
        if (!note && !isDocumentPath(from)) {
          leftBehind.push({ path: from, reason: 'Not a note or a document Knowledge manages.' })
          continue
        }
        const to = typeof target === 'string' ? target : await target()
        if (note) {
          const result = await this.moveNote(from, to, updateLinks, author)
          updatedNotes += result.updatedNotes
          skipped.push(...result.skipped)
          nowHidden ||= result.nowHidden
        } else nowHidden = (await this.docs.move(from, to, author)).nowHidden || nowHidden
        moved.push({ from, to })
      } catch (error) {
        leftBehind.push({
          path: from,
          reason: error instanceof Error ? error.message : 'Couldn’t move it.',
        })
      }
    }
    return { moved, updatedNotes, skipped, leftBehind, nowHidden }
  },

  /**
   * 3.14.5 (owner): renames or moves a folder with everything `moveFiles` can move; empty subfolders come along.
   */
  async moveFolder(
    this: VaultRuntime,
    fromInput: string,
    toInput: string,
    updateLinks: boolean,
    author: KnowledgeAuthor = 'you',
  ): Promise<{
    path: string
    moved: number
    updatedNotes: number
    skipped: MoveSkipped[]
    leftBehind: LeftBehind[]
    /** One of them at least: agents could read it, and can't now. */
    nowHidden: boolean
  }> {
    const fromSegments = parseVaultPath(fromInput)
    const toSegments = parseVaultPath(toInput)
    if ([...fromSegments, ...toSegments].some((segment) => segment.startsWith('.')))
      throw new HttpError(400, 'bad_path', 'Hidden files and folders are not part of Knowledge.')
    const from = fromSegments.join('/')
    const to = toSegments.join('/')
    assertNoMemory(this.options.db.sqlite, from, to)
    if (to === from) throw new HttpError(409, 'exists', 'That name already exists.')
    if (to.startsWith(`${from}/`))
      throw new HttpError(400, 'bad_path', 'A folder can’t move into itself.')
    const { files, folders, unmanaged } = await this.serial(async () => {
      const source = await this.lookup(fromSegments)
      if (!source.stat?.isDirectory())
        throw new HttpError(404, 'not_found', 'Couldn’t find that folder.')
      if ((await this.lookup(toSegments)).stat)
        throw new HttpError(409, 'exists', 'That name already exists.')
      const contents = await this.folderContents(from)
      // The new folder and its empty subfolders first: a folder with nothing to move still moves.
      await this.prepareParent(`${to}/x`)
      for (const rel of contents.folders)
        await fs.mkdir(path.join(this.root, ...`${to}${rel.slice(from.length)}`.split('/')), {
          recursive: true,
        })
      return contents
    })
    const result = await this.moveFiles(
      files.map((rel) => ({ from: rel, to: `${to}${rel.slice(from.length)}` })),
      unmanaged,
      updateLinks,
      author,
    )
    await this.serial(async () => {
      await this.pruneFolders(from, folders)
      await this.publish({ path: from, kind: 'moved', to, by: author })
    })
    return { path: to, ...result, moved: result.moved.length }
  },

  /**
   * Removes a folder and keeps what was in it: every note and document goes to the Inbox, next to each other, with a
   * number behind its name where the name is taken. What can't move stays, and so does the folder that holds it.
   */
  async folderToInbox(
    this: VaultRuntime,
    input: string,
    author: KnowledgeAuthor = 'you',
  ): Promise<{
    inbox: string
    moved: { from: string; to: string }[]
    updatedNotes: number
    skipped: MoveSkipped[]
    leftBehind: LeftBehind[]
    /** One of them at least: agents could read it, and can't now. */
    nowHidden: boolean
  }> {
    const segments = parseVaultPath(input)
    if (segments.some((segment) => segment.startsWith('.')))
      throw new HttpError(400, 'bad_path', 'Hidden files and folders are not part of Knowledge.')
    const folder = segments.join('/')
    assertNoMemory(this.options.db.sqlite, folder)
    const { inbox, files, folders, unmanaged } = await this.serial(async () => {
      const { stat } = await this.lookup(segments)
      if (!stat?.isDirectory()) throw new HttpError(404, 'not_found', 'Couldn’t find that folder.')
      const contents = await this.folderContents(folder)
      const top = (await fs.readdir(this.root, { withFileTypes: true })).filter(
        (entry) => entry.isDirectory() && /^inbox$/i.test(entry.name),
      )
      const own = top.find((entry) => entry.name === INBOX) ?? top[0]
      const name = own?.name ?? INBOX
      if (contents.files.length > 0 && folder === name)
        throw new HttpError(
          409,
          'inbox_in_use',
          'The notes of a deleted folder go to the Inbox, so the Inbox can only go when it is empty.',
        )
      return { inbox: name, ...contents }
    })
    const free = async (rel: string): Promise<string> => {
      const target = `${inbox}/${path.posix.basename(rel)}`
      for (let n = 1; n < 1000; n += 1) {
        const candidate = n === 1 ? target : suffixed(target, n)
        if (!(await this.lookup(candidate.split('/'))).stat) return candidate
      }
      throw new HttpError(409, 'exists', 'Too many files with that name in the Inbox.')
    }
    const result = await this.moveFiles(
      files.map((rel) => ({ from: rel, to: () => free(rel) })),
      unmanaged,
      true,
      author,
    )
    await this.serial(async () => {
      await this.pruneFolders(folder, folders)
      await this.publish({ path: folder, kind: 'deleted', to: null, by: author })
    })
    return { inbox, ...result }
  },

  /**
   * Removes a folder. Without `contents`, only when nothing is in it. With `contents` (3.14.5, owner): every note (kept in
   * history, like any deleted note) and document inside is deleted first; a file Score doesn't manage stays, and so does
   * the folder that holds it.
   */
  async deleteFolderWithContents(
    this: VaultRuntime,
    input: string,
    author: KnowledgeAuthor = 'you',
  ): Promise<{ deleted: number; leftBehind: LeftBehind[] }> {
    const segments = parseVaultPath(input)
    if (segments.some((segment) => segment.startsWith('.')))
      throw new HttpError(400, 'bad_path', 'Hidden files and folders are not part of Knowledge.')
    const folder = segments.join('/')
    assertNoMemory(this.options.db.sqlite, folder)
    const { files, folders, unmanaged } = await this.serial(async () => {
      const { stat } = await this.lookup(segments)
      if (!stat?.isDirectory()) throw new HttpError(404, 'not_found', 'Couldn’t find that folder.')
      return this.folderContents(folder)
    })
    let deleted = 0
    const leftBehind = unmanaged.map(leftAlone)
    for (const rel of files) {
      try {
        if (/\.md$/i.test(rel)) await this.deleteNote(rel, author)
        else if (isDocumentPath(rel)) await this.docs.delete(rel, author)
        else {
          leftBehind.push({ path: rel, reason: 'Not a note or a document Knowledge manages.' })
          continue
        }
        deleted += 1
      } catch (error) {
        leftBehind.push({
          path: rel,
          reason: error instanceof Error ? error.message : 'Couldn’t delete it.',
        })
      }
    }
    await this.serial(async () => {
      await this.pruneFolders(folder, folders)
      await this.publish({ path: folder, kind: 'deleted', to: null, by: author })
    })
    return { deleted, leftBehind }
  },

  /** Removes a folder only when nothing is in it. */
  async deleteFolder(this: VaultRuntime, input: string): Promise<void> {
    const segments = parseVaultPath(input)
    // The empty folder of an agent that is gone may go.
    const rel = segments.join('/')
    if (!this.inMemory(rel) || this.reads(rel) !== null) assertNoMemory(this.options.db.sqlite, rel)
    return this.serial(async () => {
      const { abs, stat } = await this.lookup(segments)
      if (!stat?.isDirectory()) throw new HttpError(404, 'not_found', 'Couldn’t find that folder.')
      if ((await fs.readdir(abs)).length > 0)
        throw new HttpError(409, 'not_empty', 'The folder isn’t empty.')
      await fs.rmdir(abs)
      await this.publish({ path: segments.join('/'), kind: 'deleted', to: null, by: 'you' })
    })
  },
}

export type FolderMethods = typeof folderMethods
