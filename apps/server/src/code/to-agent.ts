import type { DatabaseSync } from 'node:sqlite'
import type { AgentSummary, MessagePart } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { agentAdmits } from '../domain/agent-lifecycle.ts'
import { createBrief } from '../domain/briefs.ts'
import { updateJob } from '../domain/exchanges/store.ts'
import { defaultJobId } from '../domain/job-sessions.ts'
import { reserveMessageRun } from '../domain/message-runs.ts'
import { assertRoomFree } from '../domain/orchestration/ownership.ts'
import { storeMessage } from '../domain/rooms.ts'
import { directChat } from '../domain/work/direct-chat.ts'
import { chatRefusal } from '../domain/work/start-work.ts'
import { isRemovedAgent } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'

// A message of the person that Code writes for them into an agent's Direct chat (RT.U4-6). There it is like any other: it waits
// its turn and can be answered, tried again and paused.

/** Not removed, and not one that was left in Hermes. A list read a moment ago can still name it. */
export const isOnTeam = (sqlite: DatabaseSync, agentId: string): boolean =>
  agentAdmits(sqlite, agentId) && !isRemovedAgent(sqlite, agentId)

/** The ids of the team, once it is known that this agent can be asked. */
export async function teamToAsk(
  {
    db,
    engines,
  }: { db: ScoreDb; engines: Pick<EnginePort['engines'], 'listAgents' | 'offReason'> },
  agentId: string,
): Promise<string[]> {
  const listed: AgentSummary[] = await engines.listAgents()
  const team = db.read((sqlite) => listed.filter(({ id }) => isOnTeam(sqlite, id)))
  if (!team.some(({ id }) => id === agentId))
    throw new HttpError(400, 'bad_request', 'Couldn’t find that agent.')
  const off = engines.offReason(agentId)
  if (off !== null) throw new HttpError(409, 'conflict', off)
  return team.map(({ id }) => id)
}

export interface ForAgent {
  /** Always the same for one thing that is sent, so it can't be there twice. */
  messageId: string
  agentId: string
  text: string
  /** Attached to it. */
  parts?: MessagePart[]
  /** What the agent is given of them. */
  note?: string
  /** `teamToAsk` */
  team: string[]
}

/** In the caller's transaction, whose identity is the message's id: what steps into a turn is found by it. */
export function storeForAgent(
  sqlite: DatabaseSync,
  { messageId, agentId, text, parts = [], note = '', team }: ForAgent,
  now: string,
): { roomId: string; drafts: DomainEventDraft[] } {
  const drafts: DomainEventDraft[] = []
  const roomId = directChat(sqlite, agentId, now, drafts)
  assertRoomFree(sqlite, roomId, 'message.post')
  const refused = chatRefusal(sqlite, roomId, {})
  if (refused) throw refused.error
  const jobId = defaultJobId(sqlite, roomId)
  drafts.push(
    ...storeMessage(
      sqlite,
      {
        ...{ id: messageId, roomId, author: { kind: 'you' }, to: [agentId] },
        ...{ parts: [{ kind: 'text', text }, ...parts], refs: [], createdAt: now },
        streaming: false,
        ...(jobId === null ? {} : { jobId }),
      },
      now,
    ),
  )
  if (jobId !== null)
    drafts.push(...updateJob(sqlite, jobId, { holder: agentId, state: 'working' }, now))
  reserveMessageRun(
    sqlite,
    {
      ...{ parentMessageId: messageId, chainId: messageId, hop: 0, roomId, agentId },
      ...{ input: text + note, agents: team },
    },
    now,
  )
  drafts.push(...createBrief(sqlite, { id: messageId, roomId, text }, now))
  return { roomId, drafts }
}
