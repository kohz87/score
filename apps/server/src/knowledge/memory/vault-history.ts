import type { DatabaseSync } from 'node:sqlite'
import type { KnowledgeCommit } from '@score/contract'
import { HttpError } from '../../errors.ts'
import { hashContent, parseNote } from '../note.ts'
import { chooseRight, clearRight } from '../rights.ts'
import type { VaultRuntime } from '../vault-runtime.ts'
import { textsOf } from './git-look.ts'
import { holdsKey } from './lines.ts'
import { fixedFolder, isMemory, readerOf, SUMMARIES } from './places.ts'
import { NO_KEYS, withReads } from './vault-memory.ts'
import { addVersion, dropOldGone, historyOf, moveVersions, versionsOf } from './versions.ts'

// The history of notes that move into Memory or out of it (RT.U2-13): it goes along both ways, and only a person reads it.

export const memoryHistoryMethods = {
  /** Copies the versions Git has of `from` to `to`, so that its history goes on. */
  async takeFromGit(this: VaultRuntime, from: string, to: string): Promise<void> {
    const texts = await textsOf(this.git, from)
    this.options.db.tx((sqlite) => {
      // It was in Memory before.
      if (from !== to) moveVersions(sqlite, from, to)
      // By the hash of then: a line that was forgotten since doesn't come back with an old version.
      const have = new Set(versionsOf(sqlite, to).map(({ at, hash }) => `${at} ${hash}`))
      for (const { path: gitPath, at, author, text } of texts) {
        const hash = hashContent(text)
        if (!have.has(`${at} ${hash}`))
          addVersion(sqlite, { path: to, at, author, hash, text, gitPath })
      }
    })
  },

  /**
   * A note that Git had before it was memory: what Git has of it stands in its history too. Once, and before anything of it is
   * forgotten, or a line that was forgotten would come back with an old version.
   */
  async completeHistory(this: VaultRuntime, rel: string): Promise<void> {
    if (!this.inMemory(rel)) return
    const versions = this.options.db.read((sqlite) => versionsOf(sqlite, rel))
    if (versions.some(({ git_path, thinned }) => git_path !== null || thinned === 1)) return
    if ((await this.git.trackedOf([rel])).size > 0) await this.takeFromGit(rel, rel)
  },

  /** The history of a note outside of Memory: Git's, and what Score kept of it while it was memory. */
  withPrivate(
    this: VaultRuntime,
    rel: string,
    git: readonly (KnowledgeCommit & { path: string })[],
  ): KnowledgeCommit[] {
    const keyOf = (path: string, at: string) => `${Date.parse(at)} ${path}`
    const known = new Set(git.map(({ path, at }) => keyOf(path, at)))
    const own = this.options.db.read((sqlite) =>
      historyOf(
        sqlite,
        rel,
        (one) => one.git_path !== null && known.has(keyOf(one.git_path, one.at)),
      ),
    )
    const shown = git.map(({ commit, at, author, message }) => ({ commit, at, author, message }))
    return [...shown, ...own].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  },

  /**
   * Before a note moves. Into a memory: it may hold no key, and is read when it is needed, whatever its properties said; its
   * history comes along. Only a person moves notes, so nobody else gets here.
   */
  async beforeMemoryMove(this: VaultRuntime, from: string, to: string): Promise<void> {
    if (!this.inMemory(to)) return
    const parts = to.split('/')
    const [reader, before] = this.options.db.read((sqlite) => [
      readerOf(sqlite, to),
      readerOf(sqlite, from),
    ])
    if (reader === null || !(parts.length === 3 || (parts.length === 4 && parts[2] === SUMMARIES)))
      throw fixedFolder()
    const { abs, stat } = await this.lookup(from.split('/'))
    const raw = await this.readRaw(abs, stat!)
    if (holdsKey(`${to}\n${raw}`)) throw new HttpError(400, 'bad_request', NO_KEYS)
    if (before === reader) return
    if ('read' in parseNote(raw).frontmatter)
      await this.save(
        { rel: from, content: withReads(raw, null), current: raw, author: 'you' },
        null,
      )
    if (this.inMemory(from)) await this.completeHistory(from)
    else await this.takeFromGit(from, to)
  },

  /** In the write that ends a move. Out of Memory agents may only read a note, until the person says more. */
  afterMemoryMove(
    this: VaultRuntime,
    sqlite: DatabaseSync,
    from: string,
    to: string,
    /** Agents could not see the new place before: that stays so. */
    wasHidden = false,
  ): void {
    moveVersions(sqlite, from, to)
    if (isMemory(sqlite, to)) clearRight(sqlite, to)
    else if (isMemory(sqlite, from) && !wasHidden) chooseRight(sqlite, to, 'read')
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
      if (!isMemory(sqlite, from) && isMemory(sqlite, to)) fromGit.push({ from, to })
      else moveVersions(sqlite, from, to)
    }
    dropOldGone(sqlite, this.now())
    return fromGit
  },
}

export type MemoryHistoryMethods = typeof memoryHistoryMethods
