import { randomUUID } from 'node:crypto'
import {
  GOAL_AGENTS_MAX,
  goalNames,
  type CommandResult,
  type Message,
  type Room,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { makeGoal } from '../../domain/goals/acts.ts'
import { boardOfRoom } from '../../domain/boards/board-room-id.ts'
import { membersFor } from '../../domain/goals/in-room.ts'
import { goalAgents, holdsGoals } from '../../domain/goals/orders.ts'
import { isCodingId } from '../../engines/engine-of.ts'
import { defaultJobId } from '../../domain/job-sessions.ts'
import { messageFromRow, storeMessage } from '../../domain/rooms.ts'
import { noteTyped } from '../../domain/telling/typed.ts'
import { HttpError } from '../../errors.ts'
import type { PostMessageDeps, WrittenElsewhere } from './post-message.ts'
import type { MessageBody } from './route-schemas.ts'

const ELSEWHERE = '/goal works in a one-to-one chat with a Codex or Claude Code agent.'
const NOBODY = '/goal works in a room when a Codex or Claude Code agent is a member.'
const bad = (message: string) => new HttpError(400, 'bad_request', message)

/** Score's own answer to /goal (decision 240), whatever sent it: the message shows the card, and no agent is given anything. */
export async function postGoal(
  { db, ingest, assertNotRewinding }: Pick<PostMessageDeps, 'db' | 'ingest' | 'assertNotRewinding'>,
  { room, body, words }: { room: Room; body: MessageBody; words: string },
  from?: WrittenElsewhere,
): Promise<{
  message: Message | undefined
  routedTo: string[]
  command: CommandResult | null
  notices?: string[]
}> {
  // Only what the person wrote where they are signed in: no words of others, nothing that an agent suggested, and no phone,
  // whose words may start nothing that outlives the message (decision 232).
  if (from?.typed === null || from?.strangers)
    throw bad('/goal has to be your own message. Write it in the chat.')
  if (from) throw bad('Start long work in Score itself: open the chat there.')
  const { agentId, able, others } = db.read((sqlite) => whoWorks(sqlite, room))
  // Named in front of /goal, they are on the list as if they had been added there; nobody is left out without a word.
  const names = goalNames(body.text).filter((name) => name !== agentId)
  const added = [...new Set([...names, ...others])].slice(0, GOAL_AGENTS_MAX)
  const unable = names.find((name) => !able.includes(name))
  if (unable) throw bad(`There is no agent called @${unable} that can work on a goal.`)
  if (body.edits) throw bad('An edit can’t become a goal. Send /goal as a new message.')
  if (body.attachments?.length || body.refs?.length || body.code)
    throw bad('/goal takes no files. Name them in the goal’s text.')
  const id = randomUUID()
  const goalId = randomUUID()
  let message: Message | undefined
  await ingest.submit({
    source: 'rooms',
    identity: id,
    apply({ sqlite, now }) {
      assertNotRewinding(room.id)
      const made: Message = {
        ...{ id, roomId: room.id, author: { kind: 'you' }, to: [], refs: [], streaming: false },
        parts: [
          { kind: 'text', text: body.text },
          { kind: 'goal', goalId },
        ],
        createdAt: now,
        ...(body.jobId ? { jobId: body.jobId } : {}),
      }
      const drafts = storeMessage(sqlite, made, now)
      message = stored(sqlite, id)
      const jobId = message.jobId ?? defaultJobId(sqlite, room.id)
      if (!jobId) throw new Error(`room ${room.id} has no default job`)
      drafts.push(...makeGoal(sqlite, { id: goalId, roomId: room.id, jobId, messageId: id, agentId, text: words, added }, now)) // prettier-ignore
      noteTyped(sqlite, { kind: 'message', id }, body.text, { given: body.given ?? '' }, now) // prettier-ignore
      return drafts
    },
  })
  return { message, routedTo: [], command: null }
}

/** Who starts, who else is on the card, and who may be named. In a room its members are on it from the start (decision 257). */
function whoWorks(sqlite: DatabaseSync, room: Room) {
  const all = goalAgents(sqlite).map((agent) => agent.agentId)
  if (room.kind === 'direct') {
    const agentId = room.leadAgentId
    if (!agentId || !holdsGoals(sqlite, agentId)) throw bad(ELSEWHERE)
    if (!all.includes(agentId))
      throw new HttpError(409, 'conflict', 'This agent can’t take a goal now.')
    return { agentId, able: all, others: [] }
  }
  const able = all.filter((id) => isCodingId(sqlite, id))
  const { starts, others } = membersFor(sqlite, room.id, able)
  if (starts === null || boardOfRoom(room.id) !== null) throw bad(NOBODY)
  return { agentId: starts, able, others }
}

const stored = (sqlite: DatabaseSync, id: string): Message =>
  messageFromRow(sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(id))
