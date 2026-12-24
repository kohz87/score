import type { WatchFrame } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { ACTIVE_RUN_STATUSES } from './brief-status.ts'
import { FRAME_COLUMNS, FrameRowSchema, toFrame } from './watch-store.ts'
import type { WatchPage } from './watch-types.ts'

export function readWatch(
  sqlite: DatabaseSync,
  agentId: string,
  { from, limit }: { from?: number | undefined; limit: number },
): WatchPage {
  const rows = z.array(FrameRowSchema).parse(
    from === undefined
      ? sqlite
          .prepare(
            `SELECT ${FRAME_COLUMNS} FROM
               (SELECT * FROM watch_frames WHERE agent_id = ? ORDER BY seq DESC LIMIT ?) ORDER BY seq`,
          )
          .all(agentId, limit)
      : sqlite
          .prepare(
            `SELECT ${FRAME_COLUMNS} FROM watch_frames
             WHERE agent_id = ? AND seq >= ? ORDER BY seq LIMIT ?`,
          )
          .all(agentId, from, limit),
  )
  const markers = z
    .array(
      z.object({
        seq: z.int().positive(),
        at: z.iso.datetime(),
        kind: z.enum(['command', 'file', 'browser', 'asked']),
      }),
    )
    .parse(
      sqlite
        .prepare(
          `SELECT seq, at, marker_kind AS kind FROM watch_frames
           WHERE agent_id = ? AND marker_kind IS NOT NULL ORDER BY seq DESC LIMIT 2000`,
        )
        .all(agentId),
    )
    .reverse()
  // A question for the human lands on the nearest earlier frame, so scrubbing to it shows what was on screen.
  const asked = z.array(z.object({ at: z.iso.datetime() })).parse(
    sqlite
      .prepare(
        `SELECT created_at AS at FROM approvals WHERE profile = ? AND visible = 1
           ORDER BY created_at DESC LIMIT 200`,
      )
      .all(agentId),
  )
  for (const { at } of asked) {
    const near = sqlite
      .prepare(
        'SELECT seq FROM watch_frames WHERE agent_id = ? AND at <= ? ORDER BY seq DESC LIMIT 1',
      )
      .get(agentId, at)
    if (near) markers.push({ seq: z.object({ seq: z.int() }).parse(near).seq, at, kind: 'asked' })
  }
  markers.sort((x, y) => x.seq - y.seq || x.at.localeCompare(y.at))
  return { frames: rows.map(toFrame), markers }
}

/** One stored frame as Watch shows it, or null when it is gone. */
export function readFrame(sqlite: DatabaseSync, agentId: string, seq: number): WatchFrame | null {
  const row = sqlite
    .prepare(`SELECT ${FRAME_COLUMNS} FROM watch_frames WHERE agent_id = ? AND seq = ?`)
    .get(agentId, seq)
  const parsed = FrameRowSchema.safeParse(row)
  return parsed.success ? toFrame(parsed.data) : null
}

const EditorFrameRow = z.object({
  agent_id: z.string(),
  run_id: z.string(),
  at: z.iso.datetime(),
  payload: z
    .string()
    .transform((text) => z.object({ path: z.string(), diff: z.string() }).parse(JSON.parse(text))),
})
export interface EditorFrame {
  agentId: string
  runId: string
  at: string
  path: string
  diff: string
}
/** The last change of a file in each run that is active, unless it is older than `since`. The newest first. */
export function editorFramesSince(sqlite: DatabaseSync, since: string): EditorFrame[] {
  const active = ACTIVE_RUN_STATUSES.map(() => '?').join(', ')
  return (
    sqlite
      // With one max(), SQLite takes the other columns from the row that has it.
      .prepare(
        `SELECT w.agent_id, w.run_id, w.at, w.payload, max(w.seq) AS seq
         FROM watch_frames w JOIN runs r ON r.id = w.run_id
         WHERE w.at >= ? AND w.surface = 'editor' AND r.status IN (${active})
         GROUP BY w.agent_id, w.run_id ORDER BY w.at DESC, seq DESC`,
      )
      .all(since, ...ACTIVE_RUN_STATUSES)
      .map((found) => {
        const { agent_id: agentId, run_id: runId, at, payload } = EditorFrameRow.parse(found)
        return { agentId, runId, at, ...payload }
      })
  )
}

/** Every change of a file in a run, in the order they were made. Null: more than `most`. */
export function editorFramesOf(
  sqlite: DatabaseSync,
  runId: string,
  most: number,
): Pick<EditorFrame, 'path' | 'diff'>[] | null {
  const rows = sqlite
    .prepare(
      `SELECT payload FROM watch_frames WHERE run_id = ? AND surface = 'editor' ORDER BY seq LIMIT ?`,
    )
    .all(runId, most + 1)
  return rows.length > most
    ? null
    : rows.map((row) => EditorFrameRow.shape.payload.parse(row['payload']))
}

export function isLive(sqlite: DatabaseSync, agentId: string): boolean {
  return (
    sqlite
      .prepare(
        "SELECT 1 FROM runs WHERE profile = ? AND status IN ('queued','running','waiting_for_approval') LIMIT 1",
      )
      .get(agentId) !== undefined
  )
}

/** The last steps in the shared browser, whichever agent took them, the oldest first. */
export function readSharedSteps(sqlite: DatabaseSync, limit: number): WatchFrame[] {
  return z
    .array(FrameRowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT ${FRAME_COLUMNS} FROM watch_frames
           WHERE surface = 'browser' AND json_extract(payload, '$.shared') = 1
           ORDER BY at DESC, seq DESC LIMIT ?`,
        )
        .all(limit),
    )
    .map(toFrame)
    .reverse()
}
