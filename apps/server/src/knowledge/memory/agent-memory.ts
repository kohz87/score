import type { DatabaseSync } from 'node:sqlite'
import type { AgentMemory, MemoryWaiting } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { rowsOf } from '../../domain/score-agents/memory-rows.ts'
import { memoryKeptBy } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { saveMemoryNote } from '../memory-notes.ts'
import type { KnowledgeVault } from '../vault.ts'
import {
  ABOUT,
  claimMissing,
  folderOfAgent,
  nameInFolder,
  readerOf,
  unreachable,
} from './places.ts'
import { MEMORY_AWAY, MEMORY_ROOM, memoryText } from './plan.ts'
import { dropSuggestion, suggestionOf, suggestionsOf, waitingAgents } from './suggestions.ts'
import { chatOf, takenAway } from './versions.ts'

// What an agent remembers, for its prompts and for the person's page (RT.U2-13). Works without a vault too: then it says that memory
// can't be read, and refuses to write.

export type ReadMemory = (sqlite: DatabaseSync, agentId: string) => string

export interface MemoryDeps {
  db: ScoreDb
  /** Undefined while Knowledge is off. */
  vault: KnowledgeVault | undefined
}

/** For an agent with the tools of memory. */
export const memoryForPrompt = (
  vault: KnowledgeVault | undefined,
  sqlite: DatabaseSync,
  agentId: string,
): string => {
  const look = vault?.memoryOf(sqlite, agentId)
  return look ? memoryText(look) : MEMORY_AWAY
}

/** For a coding program: what is read in every chat. The rest it finds with `recall`, where it has the tools (coding/memory). */
export const memoryForProgram = (
  vault: KnowledgeVault | undefined,
  sqlite: DatabaseSync,
  agentId: string,
): string => vault?.memoryOf(sqlite, agentId)?.always ?? ''

const RoomRow = z.object({ room_id: z.string(), name: z.string() })

/** By its title: an agent has many chats in one room. */
function chatOfRun(sqlite: DatabaseSync, runId: string | null) {
  const row =
    runId === null
      ? undefined
      : sqlite
          .prepare(
            `SELECT r.id AS room_id, COALESCE(NULLIF(j.title, ''), r.name) AS name FROM message_runs m
               JOIN rooms r ON r.id = m.room_id LEFT JOIN jobs j ON j.id = m.job_id WHERE m.run_id = ?`,
          )
          .get(runId)
  if (row === undefined) return null
  const { room_id: roomId, name } = RoomRow.parse(row)
  return { roomId, name }
}

export class PersonMemory {
  constructor(private readonly deps: MemoryDeps) {}

  look(agentId: string): AgentMemory {
    const { db, vault } = this.deps
    if (vault) db.tx((sqlite) => claimMissing(sqlite, vault.vault))
    return db.read((sqlite) => {
      const look = vault?.memoryOf(sqlite, agentId) ?? null
      return {
        kept: memoryKeptBy(sqlite, agentId),
        ...{ agentId, state: look ? 'ready' : 'away', folder: look?.folder ?? null },
        ...{ used: look?.used ?? 0, room: MEMORY_ROOM },
        notes: (look?.files ?? []).map(({ path, name, reads, problem }) => ({
          ...{ path, name, reads, inPrompt: look!.inPrompt.has(path) },
          problem: look!.leftOut.get(path) ?? problem,
          chat: chatOf(sqlite, path),
        })),
        gone: look?.folder
          ? takenAway(sqlite, look.folder).map((one) => ({ ...one, name: nameInFolder(one.path) }))
          : [],
        suggestions: suggestionsOf(sqlite, agentId).map(
          ({ id, kind, note, text, at, run_id: runId }) => ({
            ...{ id, kind, note, text, at, chat: chatOfRun(sqlite, runId) },
          }),
        ),
        waiting: rowsOf(sqlite, agentId).length,
      }
    })
  }

  /** The person writes a fact into a note, or into the one about the agent's work. */
  add(agentId: string, text: string, path?: string): Promise<{ path: string; etag: string }> {
    const vault = this.there()
    const mine = this.deps.db.read(
      (sqlite) => path === undefined || readerOf(sqlite, path) === agentId,
    )
    if (!mine) throw new HttpError(404, 'not_found', 'Couldn’t find that note.')
    const note = path === undefined ? ABOUT.work : nameInFolder(path)
    return vault.remember({ agentId, text, note, author: 'you' })
  }

  /** Takes a suggestion or drops it. It goes when it is written, so a stop in between only asks again. */
  async answer(agentId: string, id: string, accept: boolean): Promise<void> {
    const { db } = this.deps
    const ask = db.read((sqlite) => suggestionOf(sqlite, agentId, id))
    if (accept) {
      const vault = this.there()
      const author = { agentId }
      const { note, text, run_id: runId } = ask
      if (ask.kind === 'add') await vault.remember({ agentId, text, note, author, runId })
      else if (ask.kind === 'summary') {
        const frontmatter = z.record(z.string(), z.unknown()).parse(JSON.parse(ask.frontmatter))
        await saveMemoryNote({ vault, db }, agentId, { note, text, frontmatter })
      } else {
        const found = db.read((sqlite) => {
          const look = vault.memoryOf(sqlite, agentId)
          const hash = look && vault.memoryFact(look, note, text)
          return hash ? { hash, path: vault.memoryPath(look.folder!, note) } : null
        })
        if (found) await vault.forgetFact(found.path, found.hash)
      }
    }
    db.tx((sqlite) => dropSuggestion(sqlite, id))
  }

  /** The agents with something that waits for the person, for the bell. */
  waiting(): MemoryWaiting {
    const { db, vault } = this.deps
    // One whose first note is a suggestion has no folder yet.
    const isNew = db.read((sqlite) =>
      waitingAgents(sqlite).some(({ agentId }) => folderOfAgent(sqlite, agentId) === null),
    )
    if (isNew && vault) db.tx((sqlite) => claimMissing(sqlite, vault.vault))
    return db.read((sqlite) => ({
      items: waitingAgents(sqlite).flatMap(({ agentId, count, at }) => {
        const folder = folderOfAgent(sqlite, agentId)
        if (folder === null) return []
        const first = sqlite
          .prepare(
            'SELECT path FROM knowledge_notes WHERE substr(path, 1, ?) = ? ORDER BY path LIMIT 1',
          )
          .get(folder.length + 1, `${folder}/`)
        const note = first === undefined ? null : z.object({ path: z.string() }).parse(first).path
        return [{ agentId, count, at, folder, note }]
      }),
    }))
  }

  private there(): KnowledgeVault {
    if (!this.deps.vault) throw unreachable()
    return this.deps.vault
  }
}
