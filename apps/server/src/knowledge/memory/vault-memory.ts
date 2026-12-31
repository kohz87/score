import type { DatabaseSync } from 'node:sqlite'
import type { KnowledgeAuthor } from '@score/contract'
import { HttpError } from '../../errors.ts'
import { noteText } from '../../domain/score-agents/memory-rows.ts'
import { etagOf, hashContent, parseNote, parseNotePath, serialiseNote } from '../note.ts'
import type { VaultRuntime } from '../vault-runtime.ts'
import { factOf, factsOf, hashOfFact, holdsKey } from './lines.ts'
import {
  ABOUT,
  claimFolder,
  fixedFolder,
  folderOfAgent,
  foldPath,
  isMemory,
  readerOf,
  SUMMARIES,
  unreachable,
} from './places.ts'
import {
  AGENTS_ROOM,
  filledByAgents,
  MEMORY_ROOM,
  planMemory,
  type MemoryPlan,
  type MemoryFile,
} from './plan.ts'
import { memoryFileOf, MEMORY_NOTE_BYTES, readMemoryFolder } from './read-folder.ts'
import { keepVersion, linesOfAgents, versionsOf } from './versions.ts'
import { excludeFolders } from './git-look.ts'

// The vault's side of memory (RT.U2-13): what an agent's folder holds now, and every write into one. All under the vault's lock.

/** One fact, in characters. */
export const MAX_FACT = 2000

export interface MemoryLook extends MemoryPlan {
  folder: string | null
  files: readonly MemoryFile[]
}

export interface Remember {
  agentId: string
  text: string
  /** Its name in the folder, without `.md`. A note that isn't there is made. */
  note: string
  author: KnowledgeAuthor
  runId?: string | null
  /** Throws when the author may not write any more; asked again right before the file changes. */
  assertStill?: () => void
}

const refused = (message: string) => new HttpError(400, 'bad_request', message)
export const NO_KEYS = 'Keys and passwords are not kept in memory.'
const FULL =
  'This doesn’t fit into what the agent reads in every chat. Shorten or forget something there first, or keep it in a note that is read when it is needed.'
const AGENTS_FULL =
  'What agents write may fill two thirds of what is read in every chat, and that is full. Shorten or forget one of those lines first, or keep this in a note that is read when it is needed.'

/** With whose lines are whose. Only notes in every chat share a room. */
const withAgents = (sqlite: DatabaseSync, file: MemoryFile): MemoryFile =>
  file.reads === 'always' ? { ...file, agents: linesOfAgents(sqlite, file.path) } : file

/** The two notes about work and person are read in every chat from the start; every other note when it is needed. */
const startsAs = (note: string): 'always' | 'needed' =>
  Object.values<string>(ABOUT).some((name) => foldPath(name) === foldPath(note))
    ? 'always'
    : 'needed'

export const memoryMethods = {
  /** Whether this is the folder of an agent, or lies in one. */
  inMemory(this: VaultRuntime, rel: string): boolean {
    return isMemory(this.options.db.sqlite, rel)
  },

  /** Before a file gets there: what agents remember stays out of what anybody adds to Git. */
  async hideFromGit(this: VaultRuntime, folders: string[]): Promise<void> {
    const fresh = folders.filter((folder) => !this.excluded.has(folder))
    if (fresh.length === 0) return
    try {
      await excludeFolders(this.git, this.root, fresh)
      for (const folder of fresh) this.excluded.add(folder)
    } catch (error) {
      this.options.log?.warn({ err: error }, 'Couldn’t tell Git to leave memory out')
    }
  },

  /** Null when Knowledge's folder can't be read. Reads the files, not the index. */
  memoryOf(this: VaultRuntime, sqlite: DatabaseSync, agentId: string): MemoryLook | null {
    const folder = folderOfAgent(sqlite, agentId)
    const files = folder === null ? [] : readMemoryFolder(this.root, folder)
    if (files === null) return null
    // Notes that were there a moment ago, and now not one of them: the disk is gone, not the memory.
    if (files.length === 0 && folder !== null && this.expectsNotes(sqlite, folder)) return null
    const known = files.map((file) => withAgents(sqlite, file))
    return { folder, files: known, ...planMemory(known) }
  },

  /** The agent whose memory this place is in; null for none. */
  reads(this: VaultRuntime, rel: string): string | null {
    return this.options.db.read((sqlite) => readerOf(sqlite, rel))
  },

  expectsNotes(this: VaultRuntime, sqlite: DatabaseSync, folder: string): boolean {
    const count = sqlite
      .prepare('SELECT 1 FROM knowledge_notes WHERE substr(path, 1, ?) = ? LIMIT 1')
      .get(folder.length + 1, `${folder}/`)
    return count !== undefined
  },

  /** What a changed or new file of Memory leaves behind: a version, also for one that somebody changed outside of Score. */
  keepMemory(
    this: VaultRuntime,
    sqlite: DatabaseSync,
    rel: string,
    hash: string,
    text: string,
    author: KnowledgeAuthor,
  ): void {
    const writing = this.writing?.rel === rel ? this.writing : null
    const at = new Date(this.now()).toISOString()
    const runId = writing?.runId ?? null
    const version = { path: rel, at, author, runId, hash, text }
    keepVersion(sqlite, version, writing?.apart)
  },

  /**
   * Whether `next` may stand at `rel`: refused with a key in it, where no agent has its folder, for another agent, and when a
   * note that is read in every chat would not fit any more. `current`: the file as it is, null for a new one.
   */
  assertMemory(
    this: VaultRuntime,
    rel: string,
    current: string | null,
    next: string,
    author: KnowledgeAuthor,
  ): void {
    if (holdsKey(`${rel}\n${next}`)) throw refused(NO_KEYS)
    if (Buffer.byteLength(next) > MEMORY_NOTE_BYTES)
      throw new HttpError(413, 'payload_too_large', 'A note in memory can have at most 256 KB.')
    const parts = rel.split('/')
    this.options.db.read((sqlite) => {
      const known =
        parts.length === 3 ||
        (parts.length === 4 && parts[2] === SUMMARIES) ||
        // It was there before, where an older Score put it, and comes back.
        (current === null && versionsOf(sqlite, rel).length > 0)
      const reader = readerOf(sqlite, rel)
      if (typeof author !== 'string' && author.agentId !== reader)
        throw new HttpError(403, 'not_yours', 'This is the memory of somebody else.')
      if (current !== null && reader === null) return
      if (current === null && (!known || reader === null)) throw fixedFolder()
      if (memoryFileOf(rel, next, 0).reads !== 'always') return
      const files = readMemoryFolder(this.root, folderOfAgent(sqlite, reader!)!)
      if (files === null) throw unreachable()
      const others = files
        .filter((file) => file.path !== rel)
        .map((file) => withAgents(sqlite, file))
      const changed = withAgents(sqlite, memoryFileOf(rel, next, 0))
      const now = planMemory([...others, changed])
      // Too much of an agent's is no reason to refuse the person: their lines come first.
      const full =
        typeof author === 'string'
          ? now.lacksPersons
          : [...now.leftOut.values()].includes('no_room')
      // What makes it smaller always goes: that is how somebody gets out of a full memory.
      const was = current === null ? null : memoryFileOf(rel, current, 0)
      const shrinks = was?.reads === 'always' && next.length < current!.length
      if (full && !shrinks) throw new HttpError(409, 'memory_full', FULL)
      if (typeof author === 'string' || shrinks) return
      const had = new Set(current === null ? [] : factsOf(current).map(hashOfFact))
      const fresh = factsOf(next)
        .map(hashOfFact)
        .filter((hash) => !had.has(hash))
      const mine = { ...changed, agents: new Set([...(changed.agents ?? []), ...fresh]) }
      if (filledByAgents([...others, mine]) > AGENTS_ROOM)
        throw new HttpError(409, 'memory_full', AGENTS_FULL)
    })
  },

  /** Adds one fact to a note of the agent, as a line of its own. The same fact twice is one. */
  remember(
    this: VaultRuntime,
    ask: Remember,
  ): Promise<{ path: string; etag: string; isNew: boolean }> {
    const { agentId, note, author, assertStill } = ask
    const fact = factOf(noteText(ask.text))
    return this.serial(async () => {
      if (fact === '') throw refused('A note needs a text.')
      if (Array.from(fact).length > MAX_FACT)
        throw refused(`One fact can have at most ${MAX_FACT} characters.`)
      if (holdsKey(ask.text)) throw refused(NO_KEYS)
      assertStill?.()
      const folder = this.options.db.tx((sqlite) => claimFolder(sqlite, this.root, agentId))
      const rel = this.memoryPath(folder, note)
      const { abs, stat } = await this.lookup(rel.split('/'))
      const current = stat ? await this.readRaw(abs, stat) : null
      if (current !== null && factsOf(current).includes(fact))
        return { path: rel, etag: etagOf(hashContent(current)), isNew: false }
      const body = current ?? serialiseNote('', { read: startsAs(note) })
      const next = `${body}${body.endsWith('\n') ? '' : '\n'}- ${fact}\n`
      const saved = await this.save(
        { rel, content: next, current, author, assertStill },
        ask.runId ?? null,
      )
      return { path: rel, etag: saved.etag, isNew: true }
    })
  },

  /** The path of a note in an agent's folder, whatever capitals the agent used. */
  memoryPath(this: VaultRuntime, folder: string, note: string): string {
    const rel = parseNotePath(`${folder}/${note.trim().replace(/\.md$/i, '')}.md`)
    if (!foldPath(rel).startsWith(`${foldPath(folder)}/`)) throw refused('That name can’t be used.')
    const files = readMemoryFolder(this.root, folder)
    if (files === null) throw unreachable()
    return files.find((file) => foldPath(file.path) === foldPath(rel))?.path ?? rel
  },

  /** In every chat, or when it is needed. Only this line of the note's properties changes. */
  setReads(this: VaultRuntime, input: string, reads: 'always' | 'needed'): Promise<void> {
    const rel = parseNotePath(input)
    return this.serial(async () => {
      if (!this.inMemory(rel)) throw refused('Only a note in memory is read in every chat.')
      const { abs, stat } = await this.lookup(rel.split('/'))
      if (!stat?.isFile()) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
      const current = await this.readRaw(abs, stat)
      const content = withReads(current, reads)
      if (content !== current) await this.save({ rel, content, current, author: 'you' }, null)
    })
  },

  /** The facts of a note that say this. */
  memoryFact(this: VaultRuntime, look: MemoryLook, note: string, text: string): string | null {
    const file = look.files.find((one) => foldPath(one.name) === foldPath(note.trim()))
    const fact = factOf(text.replace(/^>\s?/, ''))
    return file && fact !== '' && factsOf(file.body).includes(fact) ? hashOfFact(fact) : null
  },
}

/** The note with this way of reading it, everything else as it was. */
export function withReads(raw: string, reads: 'always' | 'needed' | null): string {
  const { frontmatter, body } = parseNote(raw)
  if ((frontmatter['read'] ?? null) === reads) return raw
  const rest = Object.fromEntries(Object.entries(frontmatter).filter(([key]) => key !== 'read'))
  return serialiseNote(body, reads === null ? rest : { read: reads, ...rest })
}

export { MEMORY_ROOM }
export type MemoryMethods = typeof memoryMethods
