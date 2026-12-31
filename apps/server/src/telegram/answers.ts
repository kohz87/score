import { folderOfMessage, type MessagePart } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { readAgent } from '../domain/agents.ts'
import { plainReply } from '../domain/exchanges/plain-reply.ts'
import { wholeReply } from '../domain/reply-parts.ts'
import { messageFromRow } from '../domain/rooms.ts'
import { redact } from '../redact.ts'
import { FIRST_TURNS, FROM_TELEGRAM } from './chains.ts'
import { nothingToTell, putOutbox, type OutBody, type Place } from './outbox.ts'
import { pieces } from './split.ts'

// The final answers to what the person wrote in Telegram (RT.U5-2 c). Found by what stands in the database, not by an event,
// so a crash loses none: an answer that isn't in the outbox yet is found at the next look.

const RowSchema = z.object({
  message_id: z.string(),
  job_id: z.string().nullable(),
  direct: z.number(),
})
/** A reply is final when it is written and handed nothing on. */
export const FINAL = `
  WITH first AS (${FIRST_TURNS})
  SELECT DISTINCT t.message_id, t.job_id, room.kind = 'direct' AS direct, t.created_at
  FROM first CROSS JOIN message_runs t ON t.chain_id = first.chain_id
  CROSS JOIN messages m ON m.id = t.message_id
  CROSS JOIN rooms room ON room.id = t.room_id
  WHERE t.state IN ('completed', 'failed') AND t.rewound_at IS NULL
    AND t.purpose IS NULL AND (t.created_at >= first.at OR t.turn_id = first.turn_id)
    AND NOT EXISTS (SELECT 1 FROM telegram_outbox o WHERE o.origin = 'answer:' || t.message_id)
    AND NOT EXISTS (SELECT 1 FROM message_runs next WHERE next.parent_message_id = t.message_id)
    AND m.streaming = 0 AND m.deleted_at IS NULL
  ORDER BY t.created_at, t.message_id LIMIT 20`

/** Files a message brings along, at most; the rest is in Score. */
const FILES = 10
/** Files an agent only wrote: more than these are its work, not its answer. */
const WRITTEN = 3

type FileBody = Extract<OutBody, { kind: 'file' }>
const baseName = (path: string) => path.split('/').pop() || 'file'

/** `messageId`: the message they stand in, for its files are where its turn worked (docs/bugs/v2.md, NEW RF-5). */
export function filesIn(parts: readonly MessagePart[], agentId: string, messageId?: string) {
  const at = messageId === undefined ? {} : { folder: folderOfMessage(messageId) }
  const handed = new Map<string, FileBody>()
  const written = new Map<string, FileBody>()
  for (const part of parts) {
    if (part.kind === 'document' || part.kind === 'image')
      handed.set(part.mediaId, {
        ...{ kind: 'file', name: part.kind === 'document' ? part.name : 'picture' },
        from: { mediaId: part.mediaId },
      })
    // A file in somebody else's folder is that agent's to show.
    if (part.kind === 'workspace' && part.agentId === agentId)
      handed.set(part.path, {
        ...{ kind: 'file', name: baseName(part.path) },
        from: { agentId, path: part.path, ...at },
      })
    if (part.kind === 'file')
      written.set(part.path, {
        ...{ kind: 'file', name: baseName(part.path), from: { agentId, path: part.path, ...at } },
      })
  }
  for (const path of handed.keys()) written.delete(path)
  const few = written.size <= WRITTEN ? [...written.values()] : []
  const all = [...handed.values(), ...few]
  const files = all.slice(0, FILES)
  return { files, inScore: handed.size + written.size - files.length }
}

/** Puts every new final answer into the outbox; returns whether there was one. */
export function lookForAnswers(sqlite: DatabaseSync, now: string): boolean {
  const rows = z.array(RowSchema).parse(sqlite.prepare(FINAL).all())
  for (const { message_id: id, job_id: jobId, direct } of rows) {
    const { author, parts: newest, roomId } = messageFromRow(
      sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(id),
    ) // prettier-ignore
    const parts = wholeReply(sqlite, id, newest)
    const agentId = author.kind === 'agent' ? author.agentId : ''
    const said = parts
      .flatMap((part) => (part.kind === 'text' ? [plainReply(part.text)] : []))
      .join('\n\n')
    const { files, inScore } = filesIn(parts, agentId, id)
    const more =
      inScore > 0 ? `${inScore} ${inScore === 1 ? 'file is' : 'files are'} only in Score.` : ''
    // As everywhere before something leaves: keys are taken out of the whole, before it is cut.
    const words = redact([said.trim(), more].filter(Boolean).join('\n\n'))
    const name = direct === 1 ? '' : `${readAgent(sqlite, agentId)?.name ?? agentId}:\n`
    const texts = words ? pieces(name + words) : []
    const place: Place = { roomId, jobId }
    const origin = `answer:${id}`
    const bodies: OutBody[] = [...texts.map((text) => ({ kind: 'text' as const, text })), ...files]
    if (bodies.length === 0) nothingToTell(sqlite, origin, now)
    let after: number | null = null
    for (const [index, body] of bodies.entries()) {
      const told = { origin: index === 0 ? origin : `${origin}:${index}`, body, place, after }
      const n = putOutbox(sqlite, told, now)
      if (body.kind === 'text') after = n
    }
  }
  return rows.length > 0
}

/**
 * Whether somebody works on what was asked from there: Telegram shows that they write. The index is named, because by the numbers
 * nearly every turn has the same state, and SQLite then prefers to read them all.
 */
export const WORKING = `
  SELECT 1 FROM message_runs t INDEXED BY message_runs_queue WHERE t.state = 'active' AND ${FROM_TELEGRAM('t', '?1')} LIMIT 1`
export const isWorking = (sqlite: DatabaseSync, since: string): boolean =>
  sqlite.prepare(WORKING).get(since) !== undefined
