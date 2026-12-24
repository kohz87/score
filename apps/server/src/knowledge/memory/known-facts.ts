import type { DatabaseSync } from 'node:sqlite'
import { rowsOf } from '../../domain/score-agents/memory-rows.ts'
import { factOf, factsOf } from './lines.ts'
import { folderOfAgent, SUMMARIES } from './places.ts'

/** The facts an agent has, inside a write of the database: by the newest versions of its notes, and what still waits. */
export function knownFacts(sqlite: DatabaseSync, agentId: string): string[] {
  const folder = folderOfAgent(sqlite, agentId)
  const texts =
    folder === null
      ? []
      : (sqlite
          .prepare(
            `SELECT text FROM memory_versions v WHERE substr(path, 1, ?) = ? AND substr(path, 1, ?) != ?
               AND NOT EXISTS (SELECT 1 FROM memory_versions n WHERE n.path = v.path AND (n.at, n.id) > (v.at, v.id))`,
          )
          .all(
            ...([folder.length + 1, `${folder}/`] as const),
            ...([folder.length + SUMMARIES.length + 2, `${folder}/${SUMMARIES}/`] as const),
          ) as { text: string }[])
  const waiting = rowsOf(sqlite, agentId).map(({ text }) => factOf(text))
  return [...new Set([...texts.flatMap(({ text }) => factsOf(text)), ...waiting])]
}
