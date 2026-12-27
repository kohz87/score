import type { DatabaseSync } from 'node:sqlite'
import {
  deleteRows,
  rowsOf,
  agentsWithRows,
  type MemoryRow,
} from '../../domain/score-agents/memory-rows.ts'
import { hashContent, serialiseNote } from '../note.ts'
import type { VaultRuntime } from '../vault-runtime.ts'
import { factOf, factsOf, hashOfFact, withoutFact } from './lines.ts'
import { ABOUT, claimFolder, unreachable } from './places.ts'
import { planMemory } from './plan.ts'
import { memoryFileOf, readMemoryFolder } from './read-folder.ts'
import { addVersion, dropVersions, versionsOf } from './versions.ts'

// Facts that wait in rows become lines of notes (RT.U2-13): once those of an older Score, and later what a copy from Hermes
// brings, which is one write of the database and can't write files. A row goes only when its file is on the disk.

/** Facts for which there is no more room in every chat. */
const MORE = 'Earlier notes'

const lineOf = (row: MemoryRow): string => `- ${factOf(row.text)}\n`

interface Waiting {
  before: string | null
  now: string
  rows: MemoryRow[]
  /** Those it says already. */
  there: MemoryRow[]
}

export const rowMethods = {
  /** All agents, one after the other. What fails stays a row and is tried again. */
  moveRows(this: VaultRuntime): Promise<void> {
    return this.serial(async () => {
      for (const agentId of this.options.db.read(agentsWithRows))
        await this.moveRowsOf(agentId).catch((error: unknown) =>
          this.options.log?.warn({ err: error, agentId }, 'Couldn’t move an agent’s memory yet'),
        )
    })
  },

  async moveRowsOf(this: VaultRuntime, agentId: string): Promise<void> {
    const folder = this.options.db.tx((sqlite) => claimFolder(sqlite, this.root, agentId))
    const files = readMemoryFolder(this.root, folder)
    if (files === null) throw unreachable()
    const rows = this.options.db.read((sqlite) => rowsOf(sqlite, agentId))
    /** What each note says before, and with every row that is new to it. */
    const notes = new Map<string, Waiting>()
    const noteAt = async (name: string, reads: 'always' | 'needed') => {
      const rel = this.memoryPath(folder, name)
      const had = notes.get(rel)
      if (had) return { rel, note: had }
      const { abs, stat } = await this.lookup(rel.split('/'))
      const before = stat ? await this.readRaw(abs, stat) : null
      const now = before ?? serialiseNote('', { read: reads })
      const note: Waiting = {
        before,
        now: now.endsWith('\n') ? now : `${now}\n`,
        rows: [],
        there: [],
      }
      notes.set(rel, note)
      return { rel, note }
    }
    const fits = (rel: string, text: string): boolean => {
      const others = files.filter((file) => file.path !== rel && !notes.has(file.path))
      const mine = [...notes].map(([at, { now }]) => memoryFileOf(at, at === rel ? text : now, 0))
      return ![...planMemory([...others, ...mine]).leftOut.values()].includes('no_room')
    }
    for (const row of rows) {
      const wanted = await noteAt(row.id.startsWith('u-') ? ABOUT.person : ABOUT.work, 'always')
      const spare = notes.get(this.memoryPath(folder, MORE)) ?? (await this.spareNote(folder, MORE))
      // It was moved before a stop, or the person wrote the same.
      const fact = factOf(row.text)
      if (factsOf(wanted.note.now).includes(fact)) {
        wanted.note.there.push(row)
        continue
      }
      if (factsOf(spare?.now ?? '').includes(fact)) continue
      const target = fits(wanted.rel, wanted.note.now + lineOf(row))
        ? wanted.note
        : (await noteAt(MORE, 'needed')).note
      target.now += lineOf(row)
      target.rows.push(row)
    }
    for (const [rel, { before, now, rows: added, there }] of notes) {
      if (added.length === 0) {
        this.options.db.tx((sqlite) => datesAfterStop(sqlite, rel, now, there))
        continue
      }
      const abs = await this.prepareParent(rel)
      if (before !== null) await this.assertClean(abs)
      await this.atomicWrite(abs, now, { hash: before === null ? null : hashContent(before) }, true)
      this.options.db.tx((sqlite) => replay(sqlite, rel, before, added))
      await this.indexFile(rel, null)
      await this.publish({ path: rel, kind: 'written', to: null, by: { agentId } })
    }
    this.options.db.durableTx((sqlite) => deleteRows(sqlite, rows))
  },

  async spareNote(
    this: VaultRuntime,
    folder: string,
    name: string,
  ): Promise<{ now: string } | null> {
    const { abs, stat } = await this.lookup(this.memoryPath(folder, name).split('/'))
    return stat?.isFile() ? { now: await this.readRaw(abs, stat) } : null
  },
}

/** One version for each fact, with its own date, writer and chat. */
function replay(
  sqlite: DatabaseSync,
  rel: string,
  before: string | null,
  rows: readonly MemoryRow[],
): void {
  let text = before ?? serialiseNote('', { read: rel.endsWith(`${MORE}.md`) ? 'needed' : 'always' })
  if (!text.endsWith('\n')) text += '\n'
  for (const row of rows) {
    text += lineOf(row)
    const author = row.written_by === 'person' ? 'you' : { agentId: row.agent_id }
    const { created_at: at, run_id: runId } = row
    addVersion(sqlite, { path: rel, at, author, runId, hash: hashContent(text), text })
  }
}

/** Score stopped after the file was written: the look at the folder saw one change from outside. The dates come back. */
function datesAfterStop(
  sqlite: DatabaseSync,
  rel: string,
  now: string,
  there: readonly MemoryRow[],
): void {
  const versions = versionsOf(sqlite, rel)
  if (there.length === 0 || versions.length !== 1 || versions[0]!.author !== 'outside') return
  dropVersions(sqlite, rel)
  const before = there.reduce((text, row) => withoutFact(text, hashOfFact(factOf(row.text))), now)
  replay(sqlite, rel, before, there)
}

export type RowMethods = typeof rowMethods
