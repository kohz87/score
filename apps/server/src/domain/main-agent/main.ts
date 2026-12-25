import { AgentIdSchema, type MainAgent } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { actsInProcess } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { agentAdmits } from '../agent-lifecycle.ts'
import { switchOffLooking } from '../looking/settings.ts'
import { createJob } from '../exchanges/store.ts'
import { defaultJobId } from '../job-sessions.ts'
import { wasRemoved } from '../score-tasks/ending.ts'
import { directChat } from '../work/direct-chat.ts'

// The main agent (RT.U5-1): the one the person speaks to on Home. `mainAgent` is the only place that says who it is and which
// chat is theirs; everything else asks it (Home, passing work on, later Telegram).

const KEY = 'mainAgent'
/** The job of the chat the person began with “New chat”; without one, or when it is gone, the chat's first thread. */
const CHAT = 'mainAgentChat'

/** An agent that Score itself runs and that is still there. The coding programs and Hermes' agents can't be it. */
export const canBeMain = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM agents_proj WHERE id = ?').get(agentId) !== undefined &&
  actsInProcess(sqlite, agentId) &&
  !wasRemoved(sqlite, agentId)

/** Null: nobody was chosen, or whoever was chosen can't be it any more. The choice is kept: an agent may get its engine back. */
export function mainAgent(sqlite: DatabaseSync): MainAgent | null {
  const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(KEY)
  const { data: agentId } = AgentIdSchema.safeParse(row?.['value'])
  if (agentId === undefined || !canBeMain(sqlite, agentId)) return null
  const room = sqlite
    .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
    .get(agentId)
  const roomId = room === undefined ? null : String(room['id'])
  const jobId =
    roomId === null ? null : (newestChat(sqlite, roomId) ?? defaultJobId(sqlite, roomId))
  return roomId === null || jobId === null ? null : { agentId, roomId, jobId }
}

function newestChat(sqlite: DatabaseSync, roomId: string): string | null {
  const row = sqlite
    .prepare(
      `SELECT j.id FROM meta m JOIN jobs j ON j.id = m.value
       WHERE m.key = ? AND j.room_id = ? AND j.deleted_at IS NULL AND j.state != 'closed'`,
    )
    .get(CHAT, roomId)
  return row === undefined ? null : String(row['id'])
}

/** A new chat on Home (RT.U5-6). It begins without the old one's words, so nothing from outside is in it; the old one stays where it is. */
export function newMainChat(sqlite: DatabaseSync, now: string): DomainEventDraft[] {
  const main = mainAgent(sqlite)
  if (!main) throw new HttpError(409, 'conflict', 'Choose your main agent first.')
  const made = createJob(sqlite, main.roomId, `Home, ${now.slice(0, 10)}`, now)
  sqlite
    .prepare(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    )
    .run(CHAT, made.job.id)
  return [...made.drafts, homeChanged(sqlite)]
}

export const candidates = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare('SELECT id FROM agents_proj ORDER BY id')
    .all()
    .map((row) => String(row['id']))
    .filter((id) => canBeMain(sqlite, id))

/** The person's choice; its chat is made with it. */
export function chooseMain(
  sqlite: DatabaseSync,
  agentId: string | null,
  now: string,
): DomainEventDraft[] {
  const drafts: DomainEventDraft[] = []
  // Whoever comes next begins with looking around and the brief off.
  if (mainAgent(sqlite)?.agentId !== agentId) switchOffLooking(sqlite, now)
  if (agentId === null) sqlite.prepare('DELETE FROM meta WHERE key = ?').run(KEY)
  else {
    if (!canBeMain(sqlite, agentId))
      throw new HttpError(
        422,
        'not_main',
        'Only an agent that Score runs itself can be the main agent.',
      )
    if (!agentAdmits(sqlite, agentId))
      throw new HttpError(409, 'conflict', 'This agent isn’t ready yet. Try again in a moment.')
    directChat(sqlite, agentId, now, drafts)
    sqlite
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(KEY, agentId)
  }
  return [...drafts, homeChanged(sqlite)]
}

export const homeChanged = (sqlite: DatabaseSync): DomainEventDraft => ({
  type: 'home.changed',
  data: { main: mainAgent(sqlite)?.agentId ?? null },
})
