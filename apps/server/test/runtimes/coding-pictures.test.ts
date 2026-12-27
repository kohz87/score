import { expect, test, vi } from 'vitest'
import { reserveMessageRun } from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import {
  addAgent,
  finished,
  ingest,
  launches,
  makeRoom,
  replies,
  roomId,
  runs,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// Claude Code and Codex get no picture from Score, and the person hears of it (NEW A7-5).

setupCodingRuntime()

/** A message with a picture for the agent, as the chat stores it. */
const send = (id: string, text: string) =>
  ingest.submit({
    ...{ source: 'test', identity: id },
    apply: ({ sqlite, now }) => {
      const drafts = storeMessage(
        sqlite,
        {
          ...{ id, roomId, author: { kind: 'you' as const }, to: ['coder'], refs: [] },
          parts: [
            { kind: 'text', text },
            { kind: 'image', mediaId: 'm1' },
          ],
          ...{ streaming: false, createdAt: now },
        },
        now,
      )
      reserveMessageRun(
        sqlite,
        {
          ...{ parentMessageId: id, chainId: id, hop: 0, roomId, agentId: 'coder' },
          ...{ input: text, agents: ['coder'] },
        },
        now,
      )
      return drafts
    },
  })
const lastText = () => {
  const last = replies()
    .at(-1)
    ?.parts.findLast((part) => part.kind === 'text')
  return last?.kind === 'text' ? last.text : undefined
}

test('under the reply it says that the agent can’t see pictures', async () => {
  await addAgent()
  await makeRoom()
  await send('asked', 'What is on it?')
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(lastText()).toBe("This agent can't see pictures, so it answered from the text only.")
})

test('a message that is only a picture is refused in plain words, and no program starts', async () => {
  await addAgent()
  await makeRoom()
  const before = launches
  await send('asked', ' ')
  await vi.waitFor(() =>
    expect(lastText()).toMatch(
      /^This agent can't see pictures, and your message has nothing else in it\./,
    ),
  )
  expect([runs(), launches]).toEqual([[], before])
})
