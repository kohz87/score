import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { providerRow } from '../../domain/model-providers.ts'
import type { ModelFacts } from './admission.ts'
import {
  fatesOf,
  pictureRules,
  unseenSentences,
  type Held,
  type PersonPicture,
} from './picture-rules.ts'
import type { SessionKey } from './transcript.ts'

// The person's pictures, always read from the stored messages: so a later turn, a retry and an end after a restart know them,
// and a deleted message has none.

const PartsSchema = z
  .string()
  .transform((value) => JSON.parse(value) as unknown)
  .pipe(
    z.array(
      z.object({ kind: z.string(), text: z.string().optional(), mediaId: z.string().optional() }),
    ),
  )

const RowSchema = z.object({
  turn_id: z.string(),
  parts: PartsSchema,
  deleted: z.union([z.literal(0), z.literal(1)]),
})
const MediaSchema = z.object({ content_type: z.string(), size: z.int() })

/**
 * The pictures of these turns of one session, by turn, in the order they were sent: those of the messages a turn answers, and
 * for work handed on, of those that the turn answered which gave it, through every hand it went. Which messages those are is only
 * ever read from Score's own rows, never from a text; and they must lie in the room and the job of the turn. A helper has a
 * session of its own, so it gets none.
 */
export function personPictures(
  sqlite: DatabaseSync,
  { agentId, sessionId }: SessionKey,
  turnIds: readonly string[],
): Map<string, PersonPicture[]> {
  const found = new Map<string, PersonPicture[]>()
  if (turnIds.length === 0) return found
  const rows = sqlite
    .prepare(
      `WITH RECURSIVE turns AS (
         SELECT r.* FROM json_each(?3) j JOIN runs u ON u.score_turn_id = j.value
           JOIN message_runs r ON r.turn_id = u.score_turn_id AND r.agent_id = u.profile
         WHERE u.profile = ?1 AND u.session_id = ?2 AND r.purpose IS NULL),
       -- The turn itself, then the one whose reply it goes back to, up to one that answers the person.
       back AS (
         SELECT turn_id, turn_id AS from_turn, hop, parent_message_id FROM turns
         UNION
         SELECT b.turn_id, r.turn_id, r.hop, r.parent_message_id
         FROM back b JOIN message_runs r ON r.message_id = b.parent_message_id WHERE b.hop > 0),
       ids AS (
         SELECT turn_id, iif(hop = 0, parent_message_id, chain_id) AS id, 0 AS at FROM turns
         UNION ALL SELECT turn_id, parent_message_id, 0 FROM back WHERE hop = 0
         UNION ALL SELECT b.turn_id, g.message_id, g.rowid
         FROM back b JOIN turn_messages g ON g.turn_id = b.from_turn WHERE b.hop = 0),
       said AS (
         SELECT t.turn_id, t.room_id, t.job_id, i.id, MIN(i.at) AS at FROM turns t JOIN ids i ON i.turn_id = t.turn_id
         GROUP BY t.turn_id, i.id)
       SELECT s.turn_id, m.parts, m.deleted_at IS NOT NULL AS deleted FROM said s JOIN messages m ON m.id = s.id
       WHERE m.author_kind = 'you' AND m.room_id = s.room_id
         AND (s.job_id IS NULL OR m.job_id IS NULL OR m.job_id = s.job_id)
         AND EXISTS (SELECT 1 FROM json_each(m.parts) WHERE value ->> 'kind' = 'image')
       ORDER BY s.at, m.created_at`,
    )
    .all(agentId, sessionId, JSON.stringify(turnIds))
  const media = sqlite.prepare('SELECT content_type, size FROM media WHERE id = ?')
  for (const row of rows) {
    const { turn_id, parts, deleted } = RowSchema.parse(row)
    const own = found.get(turn_id) ?? []
    found.set(turn_id, own)
    for (const { kind, mediaId } of parts) {
      if (kind !== 'image' || mediaId === undefined) continue
      const kept = deleted ? undefined : MediaSchema.safeParse(media.get(mediaId)).data
      own.push({ mediaId, contentType: kept?.content_type ?? null, bytes: kept?.size ?? 0 })
    }
  }
  return found
}

const HeldSchema = z.object({
  run_id: z.string(),
  id: z.string(),
  why: z.enum(['refused', 'full']),
})

/**
 * The pictures that this model refused in the session, or had no room for, as its answers without them say (`commitStep`); also of
 * a turn that was taken back. What had no room in another run may try again when this turn is about it.
 */
export function heldPictures(
  sqlite: DatabaseSync,
  run: SessionKey & { runId: string; turnId: string },
  { providerId, model }: { providerId: string; model: string },
): Map<string, Held> {
  const { agentId, sessionId, runId, turnId } = run
  const found = new Map<string, Held>()
  const rows = sqlite
    .prepare(
      `SELECT e.run_id, h.value ->> 'mediaId' AS id, h.value ->> 'why' AS why
       FROM score_entries e JOIN model_calls c ON c.run_id = e.run_id AND c.n = e.step,
         json_each(e.parts) p, json_each(p.value, '$.held') h
       WHERE e.agent_id = ? AND e.session_id = ? AND e.role = 'assistant' AND instr(e.parts, '"pictures_held"') > 0
         AND p.value ->> 'kind' = 'pictures_held' AND c.provider_id = ? AND c.model = ?`,
    )
    .all(agentId, sessionId, providerId, model)
    .map((row) => HeldSchema.parse(row))
  if (rows.length === 0) return found
  const pictures = personPictures(sqlite, run, [turnId]).get(turnId) ?? []
  const own = new Set(pictures.map(({ mediaId }) => mediaId))
  for (const { run_id, id, why } of rows)
    if (why === 'refused' || (!found.has(id) && (run_id === runId || !own.has(id))))
      found.set(id, why)
  return found
}

/**
 * What the person is told about pictures in the messages this run answered that the model which answered didn't get. It
 * is worked out again as for the request, so an end after a restart says it too.
 */
export function unseenPictures(
  sqlite: DatabaseSync,
  runId: string,
  models: Partial<ModelFacts>,
): string[] {
  const run = sqlite
    .prepare(
      `SELECT u.profile AS agentId, u.session_id AS sessionId, r.turn_id AS turnId
       FROM runs u JOIN message_runs r ON r.run_id = u.id WHERE u.id = ? AND r.hop = 0 AND r.purpose IS NULL`,
    )
    .get(runId) as { agentId: string; sessionId: string; turnId: string } | undefined
  if (!run) return []
  const pictures = personPictures(sqlite, run, [run.turnId]).get(run.turnId)
  if (!pictures?.length) return []
  // Its newest stored step. Without one no tool ran, so no helper either, and the newest call is the turn's own.
  const call = sqlite
    .prepare(
      `SELECT provider_id AS providerId, model FROM model_calls WHERE run_id = ?1 AND purpose = 'turn'
       ORDER BY n = (SELECT MAX(step) FROM score_entries WHERE run_id = ?1 AND agent_id = ?2 AND session_id = ?3
                     AND role = 'assistant') DESC, n DESC LIMIT 1`,
    )
    .get(runId, run.agentId, run.sessionId) as { providerId: string; model: string } | undefined
  if (!call) return []
  const rules = models.takesPictures?.(call)
    ? pictureRules(providerRow(sqlite, call.providerId)?.kind, models.windowOf?.(call) ?? null)
    : null
  const held = heldPictures(sqlite, { ...run, runId }, call)
  const fates = fatesOf({ earlier: [], own: [{ pictures }] }, rules, held)
  return unseenSentences([...fates.values()].flat())
}
