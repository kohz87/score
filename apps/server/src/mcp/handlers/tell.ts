import type { Message } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { assertAgentAdmits } from '../../domain/agent-lifecycle.ts'
import { outsideReached } from '../../domain/connector-sign-in/strangers.ts'
import { filesOf, ownPath } from '../../domain/exchanges/chat-files.ts'
import { madeIn } from '../../domain/exchanges/chat-results.ts'
import { assertRoomFree } from '../../domain/orchestration/ownership.ts'
import { rewindingRooms } from '../../domain/room-rewinding.ts'
import { storeMessage } from '../../domain/rooms.ts'
import type { TellPhone, TellState } from '../../domain/telling/phone.ts'
import { tellingTurn } from '../../domain/telling/turn.ts'
import { HttpError } from '../../errors.ts'
import { redact } from '../../redact.ts'
import { withoutHidden } from '../../visible-text.ts'
import { checkText } from './limits.ts'
import { assertMayWrite } from './rights.ts'
import { reachedBy } from './stranger-words.ts'
import type { HandlerDeps, OwnTool } from './types.ts'

// `person.tell` (decision 231): an agent writes to the person in Telegram because they asked for it. There is no field for a
// recipient, and the answer says only how it went. The same message stands in the chat, so nothing leaves unseen.

export const TELL = 'person.tell'
const TEXT_BYTES = 8 * 1024
const FILES = 3

const SAID: Readonly<Record<TellState, string>> = {
  sent: 'It is in their Telegram, and here in the chat. Don’t repeat it in your reply.',
  waits:
    'It waits and goes as soon as Telegram can be reached. It stands here in the chat. Don’t send it again.',
  ended:
    'It was taken back before it went: somebody paused, stopped or unlinked. Don’t send it again.',
  unknown:
    'Telegram didn’t say whether it took it, so Score doesn’t send it again. It stands here in the chat.',
}
const TOO_MANY: Readonly<Record<'hour' | 'day', string>> = {
  hour: 'Your team wrote to the person as often as Score allows in an hour. Say it in your reply.',
  day: 'Your team wrote to the person as often as Score allows in a day. Say it in your reply.',
}

/** Only files that were made in this work, by the rules of the files of a chat. */
async function madeHere(
  { db }: Pick<HandlerDeps, 'db'>,
  phone: TellPhone,
  { agentId, jobId }: { agentId: string; jobId: string | null },
  named: readonly string[],
): Promise<string[]> {
  if (named.length === 0) return []
  const folders = await phone.foldersOf(agentId)
  const { made } = jobId === null ? { made: [] } : db.read((sqlite) => madeIn(sqlite, jobId))
  const files = new Set(
    filesOf(made, new Map([[agentId, folders]])).files.flatMap(({ agentId: by, target, removed }) =>
      // Only of its own folder: a file of a project stays in Score.
      by === agentId && target.kind === 'workspace' && !target.folder && !removed
        ? [target.path]
        : [],
    ),
  )
  const paths = named.map((name) => {
    const own = ownPath(name, folders)
    if (typeof own === 'string' || !files.has(own.path))
      throw new HttpError(
        400,
        'bad_request',
        `“${redact(name).slice(0, 200)}” isn’t a file you made in this work. Nothing was sent.`,
      )
    // Its name would stand in the chat and in what waits to be sent.
    if ([own.path, ...own.path.split('/')].some((part) => redact(part) !== part))
      throw new HttpError(
        400,
        'bad_request',
        'The name of a file has something in it that looks like a key. Nothing was sent. Give the file another name first.',
      )
    return own.path
  })
  return [...new Set(paths)]
}

const tell: OwnTool<{ text: string; files?: string[] | undefined }> = {
  name: TELL,
  writes: true,
  description:
    'Send the person a short message on Telegram, when they asked for that: “tell me on Telegram when it is done”. It goes to their own linked account and nowhere else, and also stands in this chat. Plain text. `files`: up to 3 files you made in this work, by their path. Your reply here, also to what they wrote in Telegram, gets to them without this. The answer says whether it was sent, waits, or why not. If Telegram isn’t linked, tell them in one sentence where to link it.',
  input: {
    text: z.string().trim().min(1).max(TEXT_BYTES),
    files: z.array(z.string().min(1).max(1000)).max(FILES).optional(),
  },
  async run(caller, { text: given, files: named = [] }, deps) {
    const { db, ingest, phone } = deps
    if (!phone) throw new HttpError(503, 'unavailable', 'Telegram isn’t available here.')
    checkText(given, TEXT_BYTES)
    const { agentId } = caller
    const who = { agentId, runId: caller.via === 'engine' ? caller.runId : null }
    const turn = db.read((sqlite) => {
      phone.assertMay(sqlite, agentId)
      return tellingTurn(sqlite, who)
    })
    const files = await madeHere(deps, phone, turn, named)
    const text = redact(withoutHidden(given)).trim()
    if (!text) throw new HttpError(400, 'bad_request', 'There is nothing to read in this text.')
    let put: ReturnType<TellPhone['put']> | undefined
    await ingest.submit({
      source: 'telling',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        // All of it once more: the person may have changed something while this waited.
        if (caller.via === 'mcp') assertMayWrite(sqlite, caller)
        else caller.assertOpen(sqlite)
        phone.assertMay(sqlite, agentId)
        assertAgentAdmits(sqlite, agentId)
        const { turnId, roomId, jobId } = tellingTurn(sqlite, who)
        if (turnId !== turn.turnId) throw new HttpError(409, 'conflict', 'That turn is over.')
        assertRoomFree(sqlite, roomId, 'mcp.rooms.post')
        if (rewindingRooms.has(roomId))
          throw new HttpError(409, 'conflict', 'This room is being rewound. Try again in a moment.')
        const outside =
          outsideReached(sqlite, reachedBy(caller)) ||
          (jobId !== null && outsideReached(sqlite, { jobId }))
        const messageId = randomUUID()
        put = phone.put(sqlite, { ...turn, messageId, text, files, outside }, now)
        if (put.put !== 'new') return []
        const message: Message = {
          ...{ id: messageId, roomId, author: { kind: 'agent', agentId }, to: [], refs: [] },
          ...(jobId === null ? {} : { jobId }),
          parts: [
            {
              ...{ kind: 'text', text, toTelegram: 'waits' },
              ...(caller.via === 'mcp' ? { via: 'mcp' } : {}),
            },
            ...files.map((path) => ({ kind: 'workspace' as const, agentId, path })),
          ],
          ...{ createdAt: now, streaming: false },
        }
        return storeMessage(sqlite, message, now)
      },
    })
    if (!put) throw new Error('A message to the person was neither written nor refused')
    if (put.put === 'full') throw new HttpError(429, 'rate_limited', TOO_MANY[put.per])
    const state = await phone.settled(put.id)
    return { state, next: SAID[state] }
  },
}
export const TELL_TOOLS: readonly OwnTool[] = [tell as OwnTool]
