import type { ScoreDb } from '../../src/db/index.ts'

/** The example team and the coding agents there are now, all in the room: only who is in it gets a turn there (S6-2). */
export function everybodyIn(db: ScoreDb, roomId: string): void {
  db.sqlite
    .prepare(
      `UPDATE rooms SET members = (SELECT json_group_array(id) FROM
         (SELECT id FROM coding_agents WHERE removed_at IS NULL
          UNION SELECT value FROM json_each('["lead","builder","reviewer","designer"]'))) WHERE id = ?`,
    )
    .run(roomId)
}
