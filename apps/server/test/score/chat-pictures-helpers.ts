import type { ScoreDb } from '../../src/db/index.ts'
import { reserveMessageRun } from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { runTurn } from '../../src/runtimes/score/loop.ts'
import type { ModelRequest } from '../../src/runtimes/score/types.ts'
import { AT, copyOf, engineOn, USAGE } from './engine-helpers.ts'

// Turns with pictures of the person, on the real loop and tables, with a made-up model.

export const say = (text: string): FakeStep => ({ event: { kind: 'text', text } })
export const done: FakeStep = {
  event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null },
}
export const imagesOf = ({ messages }: Pick<ModelRequest, 'messages'>): string[] =>
  messages.flatMap(({ parts }) => parts.flatMap((p) => (p.kind === 'image' ? [p.mediaId] : [])))
export const wordsOf = ({ messages }: Pick<ModelRequest, 'messages'>): string =>
  messages.flatMap(({ parts }) => parts.flatMap((p) => ('text' in p ? [p.text] : []))).join('\n')

let hashes = 0
/** A picture as an upload leaves it in the media store's table. */
export function keep(db: ScoreDb, id: string, contentType = 'image/png', size = 1000): string {
  const sha = (++hashes).toString(16).padStart(64, '0')
  db.sqlite
    .prepare(
      'INSERT INTO media (id, sha256, content_type, size, created_at, last_used_at, refs) VALUES (?, ?, ?, ?, ?, ?, 1)',
    )
    .run(id, sha, contentType, size, AT, AT)
  return id
}
export const pictures = (...ids: string[]) =>
  ids.map((mediaId) => ({ kind: 'image' as const, mediaId }))

let count = 0
/** A message of the person in a one-to-one. */
export function message(db: ScoreDb, text: string, images: readonly string[], agentId = 'builder') {
  const id = `said-${++count}`
  const now = new Date().toISOString()
  db.tx((sqlite) =>
    storeMessage(
      sqlite,
      {
        ...{ id, roomId: `direct-${agentId}`, author: { kind: 'you' as const }, to: [agentId] },
        parts: [{ kind: 'text', text }, ...pictures(...images)],
        ...{ refs: [], streaming: false, createdAt: now },
      },
      now,
    ),
  )
  return id
}
/** The agent's turn for these messages, as the dispatcher sends it. `retry`: another attempt. */
export function turnOf(
  db: ScoreDb,
  messageIds: readonly string[],
  { agentId = 'builder', input = 'What is this?', retry = '' } = {},
) {
  const now = new Date().toISOString()
  const [first] = messageIds
  return db.tx((sqlite) => {
    const reply = reserveMessageRun(
      sqlite,
      {
        ...{ parentMessageId: first!, roomId: `direct-${agentId}`, agentId, chainId: first! },
        ...{ hop: 0, input, agents: [agentId], ...(retry ? { retryNonce: retry } : {}) },
      },
      now,
    )
    const turnId = reply.slice('reply:'.length)
    const add = sqlite.prepare(
      'INSERT INTO turn_messages (turn_id, message_id, input) VALUES (?, ?, ?)',
    )
    for (const id of messageIds) add.run(turnId, id, input)
    return { agentId, input, turnId }
  })
}

/** The engine with the real loop. `takes`: which models take pictures. */
export function sees(
  made = copyOf(),
  takes: (model: string) => boolean = () => true,
  options: Parameters<typeof engineOn>[1] = {},
) {
  return {
    ...{ made, db: made.db },
    ...engineOn(made, {
      runTurn,
      takesPictures: ({ model }) => takes(model),
      scripts: () => [say('A cat.'), done],
      ...options,
    }),
  }
}
