import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'

// How a connector's server wants its questions to the person answered, once it has said so itself (RT.R3-31): so no call
// needs a request more to find out. At another address it is another server.

export interface ServerWay {
  /** It answers a call with its question, and wants the call again with the answer (protocol 2026-07-28). */
  stateless: boolean
  /** It has asked the person something. */
  asks: boolean
}
type At = { id: string; url: string }

export function wayOf(sqlite: DatabaseSync, { id, url }: At): ServerWay {
  const row = sqlite
    .prepare('SELECT stateless, asks FROM mcp_server_ways WHERE server_id = ? AND url = ?')
    .get(id, url)
  return { stateless: row?.['stateless'] === 1, asks: row?.['asks'] === 1 }
}

export function learnWay(
  db: Pick<ScoreDb, 'tx'>,
  at: At,
  learned: Partial<ServerWay>,
  now: string,
): void {
  db.tx((sqlite) => {
    const { stateless, asks } = { ...wayOf(sqlite, at), ...learned }
    sqlite
      .prepare(
        `INSERT INTO mcp_server_ways (server_id, url, asks, stateless, learned_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (server_id) DO UPDATE SET url = excluded.url, asks = excluded.asks, stateless = excluded.stateless,
           learned_at = excluded.learned_at`,
      )
      .run(at.id, at.url, asks ? 1 : 0, stateless ? 1 : 0, now)
  })
}

/** Those of these servers that asked a person before. */
export const serversThatAsk = (sqlite: DatabaseSync): ReadonlySet<string> =>
  new Set(
    sqlite
      .prepare(
        `SELECT w.server_id AS id FROM mcp_server_ways w JOIN mcp_servers s ON s.id = w.server_id AND s.url = w.url
         WHERE w.asks = 1`,
      )
      .all()
      .map((row) => String(row['id'])),
  )
