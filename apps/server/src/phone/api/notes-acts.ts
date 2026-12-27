import type { PhoneAct } from '@score/contract'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { nameOf } from '../../domain/plain-names.ts'
import { HttpError } from '../../errors.ts'
import { noteAct, noteSave } from '../acts.ts'
import { phoneOf } from '../store.ts'
import { phoneIn, type AppApiDeps, type NotesForPhones } from './context.ts'

// What each change of Knowledge from a phone has in common (decision 238).

export function notesOf({ notes }: Pick<AppApiDeps, 'notes'>): NotesForPhones {
  if (!notes) throw new HttpError(503, 'knowledge_off', 'Knowledge isn’t on in this Score.')
  return notes
}

const CHANGED = 'This note changed since you read it. Read it again.'
const GONE = 'This note isn’t there any more.'
/** The answer for a note that isn't the one the phone has: its etag now, so that it can read it again. */
export function sendChanged(reply: FastifyReply, etag: string | null) {
  if (etag === null) throw new HttpError(404, 'not_found', GONE)
  return reply.code(409).send({ error: { code: 'changed', message: CHANGED }, etag })
}

/** The vault's word for "somebody else wrote" becomes the door's: 409 with the etag of now, or that the note is gone. */
export async function orChanged<T>(reply: FastifyReply, work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== 'precondition_failed') throw error
    return sendChanged(reply, (error.details as { etag: string | null }).etag)
  }
}

type Did =
  | { act: PhoneAct['act']; path: string; agent?: never }
  | { act: PhoneAct['act']; agent: string; path?: never }

/**
 * After the file changed: one line in Devices, and the key of the request with its answer. The file and the database aren't one write.
 * So a new note, a move, a deletion and a return write down before where they begin (`Begun`): sent again after a stop in between they
 * find it, and answer as if nothing had happened. A save, a tag, an older version and a corrected memory hear `changed` then, with what is so
 * now. Nothing is done twice.
 */
export function finish(
  { db, clock }: AppApiDeps,
  request: FastifyRequest,
  did: Did | null,
  keep?: (sqlite: DatabaseSync, now: string) => void,
): void {
  const phone = phoneIn(request)
  const now = new Date(clock()).toISOString()
  db.tx((sqlite) => {
    if (did?.act === 'note_save') noteSave(sqlite, phone, did.path!, now)
    else if (did)
      noteAct(
        ...[sqlite, phone],
        did.agent === undefined
          ? { act: did.act, detail: did.path }
          : { act: did.act, agent: { id: did.agent, name: nameOf(sqlite, did.agent) } },
        now,
      )
    // A phone that was removed since has no keys any more.
    if (phoneOf(sqlite, phone.id)) keep?.(sqlite, now)
  })
}
