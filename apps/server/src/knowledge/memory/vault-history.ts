import fs from 'node:fs/promises'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import { hashContent, parseNote } from '../note.ts'
import { clearRight } from '../rights.ts'
import type { VaultRuntime } from '../vault-runtime.ts'
import { holdsKey } from './lines.ts'
import { fixedFolder, folderFoldOf, isMemory, readerOf, SUMMARIES } from './places.ts'
import { NO_KEYS, withReads } from './vault-memory.ts'
import {
  addVersion,
  dropOldGone,
  dropVersions,
  keepGitOnly,
  moveVersions,
  versionsOf,
} from './versions.ts'

// The history of memory notes where it meets Git (RT.U2-13): notes that were in Git before, and notes that move in or out.

export const memoryHistoryMethods = {
  /** Brings the versions Git has of `from` over to `to`, so that its history goes on and forgetting knows where to look. */
  async takeFromGit(this: VaultRuntime, from: string, to: string): Promise<void> {
    if (!this.git.available) return
    const texts = await this.git.textsOf(from)
    this.options.db.tx((sqlite) => {
      // It was in Memory before.
      moveVersions(sqlite, from, to)
      const have = new Set(versionsOf(sqlite, to).map(({ git_blob }) => git_blob))
      for (const { blob, path: gitPath, at, author, text } of texts) {
        if (have.has(blob)) continue
        const git = { blob, path: gitPath }
        addVersion(sqlite, { path: to, at, author, hash: hashContent(text), text, git })
      }
    })
  },

  /** What an older Score kept in Git: its versions come over, then Git lets go of it. Can be repeated after a stop. */
  async untrackMemory(this: VaultRuntime): Promise<void> {
    const tracked = [...((await this.git.trackedPaths()) ?? [])].filter(isMemory)
    if (tracked.length === 0) return
    // An edit that never got into Git is in the file, and the index makes a version of it.
    for (const rel of tracked) if (/\.md$/i.test(rel)) await this.takeFromGit(rel, rel)
    await this.git.untrack(tracked)
  },

  /**
   * Before a note moves. Into a memory: it may hold no key, and is read when it is needed, whatever its properties said; its
   * history comes along. Only a person moves notes, so nobody else gets here.
   */
  async beforeMemoryMove(this: VaultRuntime, from: string, to: string): Promise<void> {
    if (!isMemory(to)) return
    const parts = to.split('/')
    const reader = this.options.db.read((sqlite) => readerOf(sqlite, to))
    if (reader === null || !(parts.length === 3 || (parts.length === 4 && parts[2] === SUMMARIES)))
      throw fixedFolder()
    const { abs, stat } = await this.lookup(from.split('/'))
    const raw = await this.readRaw(abs, stat!)
    if (holdsKey(`${to}\n${raw}`)) throw new HttpError(400, 'bad_request', NO_KEYS)
    if (folderFoldOf(from) === folderFoldOf(to)) return
    if ('read' in parseNote(raw).frontmatter)
      await this.save(
        { rel: from, content: withReads(raw, null), current: raw, author: 'you' },
        null,
      )
    if (!isMemory(from)) await this.takeFromGit(from, to)
  },

  /** In the write that ends a move. */
  afterMemoryMove(this: VaultRuntime, sqlite: DatabaseSync, from: string, to: string): void {
    if (isMemory(from) && !isMemory(to)) {
      keepGitOnly(sqlite, from, to)
      // As the person was told: agents may do with it what they may with a new note.
      clearRight(sqlite, to)
    } else moveVersions(sqlite, from, to)
  },

  /** Files somebody moved outside of Score: a file that is gone and a new one that says the same are one. */
  carryMemory(
    this: VaultRuntime,
    sqlite: DatabaseSync,
    gone: readonly { path: string; hash: string }[],
    fresh: readonly { rel: string; hash: string }[],
  ): { from: string; to: string }[] {
    const fromGit: { from: string; to: string }[] = []
    for (const { path: from, hash } of gone) {
      const to = fresh.find((file) => file.hash === hash)?.rel
      if (to === undefined) continue
      if (!isMemory(from) && isMemory(to)) fromGit.push({ from, to })
      else if (isMemory(from) && !isMemory(to)) keepGitOnly(sqlite, from, to)
      else moveVersions(sqlite, from, to)
    }
    dropOldGone(sqlite, this.now())
    return fromGit
  },

  /** `Memory/<agent>/<year>/<month>/` of an older Score becomes `Chat summaries`; the lists it made there go. */
  async tidySummaries(this: VaultRuntime): Promise<void> {
    const rows = this.options.db.read((sqlite) => this.noteRows(sqlite).map((row) => row.path))
    for (const from of rows) {
      const to = summaryPlace(from)
      if (to === null) continue
      const { abs, stat } = await this.lookup(from.split('/'))
      if (!stat?.isFile()) continue
      if (/\/index\.md$/.test(from)) {
        const raw = await this.readRaw(abs, stat)
        if (!raw.includes('\nScore writes this list. ')) continue
        await fs.unlink(abs)
        this.options.db.tx((sqlite) => {
          dropVersions(sqlite, from)
          this.remove(sqlite, from)
        })
      } else {
        if ((await this.lookup(to.split('/'))).stat) continue
        await this.moveNoReplace(abs, await this.prepareParent(to))
        this.options.db.tx((sqlite) => {
          moveVersions(sqlite, from, to)
          this.remove(sqlite, from)
        })
        await this.indexFile(to, null)
      }
      await this.pruneFolders(path.posix.dirname(from), [])
      await this.pruneFolders(path.posix.dirname(path.posix.dirname(from)), [])
    }
  },
}

/** Where a summary of an older Score is now; null for everything else. Old chats still link to the old place. */
export function summaryPlace(rel: string): string | null {
  const old = /^(Memory\/[^/]+)\/\d{4}\/\d{2}\/([^/]+\.md)$/.exec(rel)
  return old && `${old[1]!}/${SUMMARIES}/${old[2]!}`
}

export type MemoryHistoryMethods = typeof memoryHistoryMethods
