import type { DatabaseSync } from 'node:sqlite'
import type { AgentMemory } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { rowsOf } from '../../domain/score-agents/memory-rows.ts'
import { memoryKeptBy } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { saveMemoryNote } from '../memory-notes.ts'
import type { KnowledgeVault } from '../vault.ts'
import { ABOUT, claimMissing, isMemory, nameInFolder, readerOf } from './places.ts'
import { MEMORY_AWAY, MEMORY_ROOM, memoryText } from './plan.ts'
import { dropSuggestion, suggestionOf, suggestionsOf } from './suggestions.ts'
import { chatOf } from './versions.ts'
import { unreachable } from './vault-memory.ts'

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

/** For a coding program: what is read in every chat. It has no tool for the rest. */
export const memoryForProgram = (
  vault: KnowledgeVault | undefined,
  sqlite: DatabaseSync,
  agentId: string,
): string => vault?.memoryOf(sqlite, agentId)?.always ?? ''

const RoomRow = z.object({ room_id: z.string(), name: z.string() })

function chatOfRun(sqlite: DatabaseSync, runId: string | null) {
  const row =
    runId === null
      ? undefined
      : sqlite
          .prepare(
            `SELECT r.id AS room_id, r.name FROM message_runs m JOIN rooms r ON r.id = m.room_id WHERE m.run_id = ?`,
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
      (sqlite) => path === undefined || (isMemory(path) && readerOf(sqlite, path) === agentId),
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
        if (found) await vault.forgetFact(found.path, found.hash, author)
      }
    }
    db.tx((sqlite) => dropSuggestion(sqlite, id))
  }

  private there(): KnowledgeVault {
    if (!this.deps.vault) throw unreachable()
    return this.deps.vault
  }
}
