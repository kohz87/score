import type { ScoreDb } from '../../db/index.ts'
import { goalRoom } from '../../domain/goals/work/store.ts'
import { HttpError } from '../../errors.ts'
import type { WrittenElsewhere } from './post-message.ts'
import type { MessageBody } from './route-schemas.ts'

// What the person writes while a goal is at work (decision 241).

const conflict = (message: string) => new HttpError(409, 'conflict', message)

/** The agents work there for the goal alone; the person speaks to it in the chat it was made in. */
export function assertNotGoalRoom(db: ScoreDb, roomId: string): void {
  if (db.read((sqlite) => goalRoom(sqlite, roomId)) !== null)
    throw conflict('Agents work on a goal here. Write in the chat where you made the goal.')
}
/**
 * It goes to agents that work on their own for long, so it has to be the person's own words, written where they are signed in or on
 * their linked phone. A phone may tell the goal something; it starts and changes none (decision 232).
 */
export function assertGoalReads(body: MessageBody, from: WrittenElsewhere | undefined): void {
  if (from?.phone && from.strangers !== undefined)
    throw conflict('A goal is at work in this chat. It reads only what you write yourself.')
  if (from && (!from.phone || from.typed === null))
    throw conflict('A goal is at work in this chat. Write to it in Score.')
  if (body.attachments?.length || body.refs?.length || body.code)
    throw conflict('A goal is at work here, and it takes no files. Name them in your message.')
}
