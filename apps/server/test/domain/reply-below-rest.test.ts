import type { StreamEvent } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { noteShortened, shorteningsOf } from '../../src/domain/coding-context.ts'
import { liveMessages, messageRead } from '../../src/domain/live-messages.ts'
import { jobRunInput } from '../../src/domain/exchanges/context.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import {
  appendRunMessage,
  attachRunMessage,
  completeRunMessage,
  liveActivityDraft,
  MessageRunSchema,
  retryReply,
} from '../../src/domain/message-runs.ts'
import { instructionOf } from '../../src/domain/turn-messages.ts'
import type { DomainEventDraft } from '../../src/hub/ingest.ts'
import { noticeOf } from '../../src/phone/api/notices.ts'
import { openReplies, type Replies } from '../helpers/reply-below.ts'

// What stands above a message that was read, and what follows it, are one turn (docs/bugs/v2.md, NEW RB-4 to RB-9).

let at: Replies
let turn: Awaited<ReturnType<Replies['turn']>>
beforeEach(async () => {
  at = await openReplies()
  turn = await at.turn()
})
afterEach(() => at.close())

const text = (words: string) =>
  at.write((sqlite, now) => appendRunMessage(sqlite, turn.runId, words, now, { whole: true }))
async function asks(words: string) {
  await turn.ask(words)
  const waiting = at.read((sqlite) => liveMessages(sqlite, turn.turnId))
  return at.write((sqlite, now) =>
    waiting.flatMap((question) => messageRead(sqlite, turn.turnId, question, now)),
  )
}
const finish = (status = 'completed', output: string | null = null) =>
  at.write((sqlite, now) => {
    sqlite.prepare('UPDATE runs SET status = ?, ended_at = ?').run(status, now)
    return completeRunMessage(sqlite, turn.runId, now, { status, output, reply: output })
  })
const run = () =>
  at.read((sqlite) =>
    MessageRunSchema.parse(
      sqlite.prepare('SELECT * FROM message_runs ORDER BY rowid DESC LIMIT 1').get(),
    ),
  )
const agents = () => at.chat().filter(({ author }) => author.kind === 'agent')
const sub = (status: 'running' | 'done' | 'failed') =>
  JSON.stringify({
    ...{ status, description: 'Look around', subagentType: null },
    ...{ toolCalls: null, durationMs: null, totalTokens: null },
  })
/** An agent in the background: its call has ended, and it works on. */
const setSub = (status: 'running' | 'done' | 'failed') =>
  at.write((sqlite) => {
    sqlite.prepare("UPDATE tool_calls SET status = 'ok', subagent = ? WHERE seq = 1").run(sub(status))
    return liveActivityDraft(sqlite, turn.runId)
  }) // prettier-ignore
const first = () => agents()[0]!.parts.find((part) => part.kind === 'tool')

for (const end of ['done', 'failed'] as const)
  test(`an agent in the background, begun above, is told there when it is ${end}`, async () => {
    at.write((sqlite) => turn.tool(sqlite, 1, 'Look around'))
    setSub('running')
    await asks('And the date?')
    text('Below.\n\n')
    expect(first()).toMatchObject({ status: 'ok', subagent: { status: 'running' } })
    const events = setSub(end)
    expect(first()).toMatchObject({ subagent: { status: end } })
    const { id } = agents()[0]!
    expect(events).toContainEqual({
      type: 'message.updated',
      data: expect.objectContaining({ messageId: id, parts: agents()[0]!.parts }) as object,
    })
    // What it did is told after its end.
    at.write((sqlite) => {
      sqlite.prepare("UPDATE tool_calls SET subagent = json_set(subagent, '$.toolCalls', 2)").run()
      return liveActivityDraft(sqlite, turn.runId)
    })
    expect(first()).toMatchObject({ subagent: { status: end, toolCalls: 2 } })
    finish()
    expect(first()).toMatchObject({ subagent: { status: end, toolCalls: 2 } })
  })

test.each(['completed', 'cancelled', 'failed', 'interrupted'])(
  'nothing above is still under way after a turn that is %s',
  async (status) => {
    at.write((sqlite) => [...turn.tool(sqlite, 1, 'Look'), ...turn.tool(sqlite, 2, 'pnpm test')])
    setSub('running')
    await asks('And the date?')
    text('Below.\n\n')
    expect(JSON.stringify(agents()[0]!.parts)).toContain('"running"')
    finish(status)
    expect(agents()[0]!.parts).toMatchObject([
      { status: 'ok', subagent: { status: 'done' } },
      { status: 'ok' },
    ])
  },
)

test('tried again, the turn is told every message that it answered, once each and in order', async () => {
  at.write((sqlite) => {
    sqlite.prepare("UPDATE message_runs SET admission_input = '[frame] Please begin.'").run()
    return []
  })
  text('Above.\n\n')
  await asks('And the date?')
  text('Between.\n\n')
  await asks('And the docs?')
  text('Below.\n\n')
  finish()
  const again = () => {
    const { room_id: roomId, message_id: id } = run()
    at.write((sqlite, now) => {
      retryReply(sqlite, roomId, id, crypto.randomUUID(), now)
      return []
    })
    return run()
  }
  const TOLD = '[frame] Please begin.\n\nAnd the date?\n\nAnd the docs?'
  expect(again().admission_input).toBe(TOLD)
  const retried = run()
  expect(at.read((sqlite) => instructionOf(sqlite, retried))).toBe(
    'Please begin.\n\nAnd the date?\n\nAnd the docs?',
  )
  // And once more: still once each, and without one that was deleted since.
  const more = () => {
    at.write((sqlite) => {
      sqlite.prepare("UPDATE message_runs SET state = 'completed'").run()
      sqlite.prepare('UPDATE messages SET streaming = 0').run()
      return []
    })
    const { message_id: id, room_id: roomId } = run()
    at.write((sqlite, now) => {
    sqlite.prepare("INSERT INTO messages (id, room_id, author_kind, author_agent_id, \"to\", parts, refs, streaming, created_at, updated_at) SELECT ?, room_id, 'agent', 'coder', '[]', '[]', '[]', 0, ?, ? FROM messages LIMIT 1").run(id, now, now)
    retryReply(sqlite, roomId, id, crypto.randomUUID(), now)
    return []
  }) // prettier-ignore
    return run().admission_input
  }
  expect(more()).toBe(TOLD)
  at.write((sqlite) => {
    sqlite.prepare("UPDATE messages SET deleted_at = 'now' WHERE parts LIKE '%the date%'").run()
    return []
  })
  for (let n = 0; n < 2; n++) expect(more()).toBe('[frame] Please begin.\n\nAnd the docs?')
})

test('the turn after a second try is told what nobody read, and not what the first try read in the middle', async () => {
  const sql = (text: string, ...values: string[]) =>
    at.write((sqlite) => {
      sqlite.prepare(text).run(...values)
      return []
    })
  const noted = (source: string, identity: string) =>
    sql('INSERT INTO ingest_keys (source, identity, created_at) VALUES (?, ?, ?)', source, identity, agents()[0]!.createdAt) // prettier-ignore
  const { room_id: roomId, job_id: jobId } = run()
  sql("UPDATE message_runs SET admission_input = '[frame] Please begin.'")
  noted('routing', `input:${turn.turnId}`)
  text('Above.\n\n')
  await asks('And the date?')
  noted('rooms', at.chat().find(({ parts }) => JSON.stringify(parts).includes('the date'))!.id)
  // To another agent, while it worked.
  at.write((sqlite, now) =>
    storeMessage(
      sqlite,
      {
        ...{
          id: 'aside',
          roomId,
          author: { kind: 'you' },
          to: ['reviewer'],
          refs: [],
          streaming: false,
        },
        ...{
          parts: [{ kind: 'text', text: '@reviewer An aside.' }],
          createdAt: now,
          jobId: jobId!,
        },
      },
      now,
    ),
  )
  text('Below.\n\n')
  finish()
  const { message_id: id } = run()
  at.write((sqlite, now) => {
    const again = retryReply(sqlite, roomId, id, 'again', now)
    const turnId = again.slice('reply:'.length)
    sqlite.prepare("INSERT INTO runs (id, profile, origin, score_turn_id, status, started_at, updated_at, runtime) VALUES ('second', 'coder', 'score', ?, 'running', ?, ?, 'claude-code')").run(turnId, now, now)
    return attachRunMessage(sqlite, turnId, 'second', now)
  }) // prettier-ignore
  at.write((sqlite, now) =>
    completeRunMessage(sqlite, 'second', now, { reply: 'Both.', output: 'Both.' }),
  )
  // Only now, or it would get a turn of its own.
  noted('rooms', 'aside')
  await turn.ask('Go on.')
  const next = run()
  const told = at.read((sqlite) => jobRunInput(sqlite, next, { coding: true }))
  expect(told).toContain('An aside.')
  expect(told).not.toContain('And the date?')
  expect(told.split('Go on.')).toHaveLength(2)
})

test('a version that went on below before its first word is still a version, for the server; at its own place', async () => {
  at.write((sqlite) => {
    sqlite.prepare("UPDATE message_runs SET alternative_of = 'the-first'").run()
    sqlite.prepare("UPDATE messages SET alternative_of = 'the-first' WHERE author_kind = 'agent'").run()
    return []
  }) // prettier-ignore
  await asks('And the date?')
  text('Below.\n\n')
  expect(agents()).toMatchObject([{ alternativeOf: 'the-first', beganAbove: true }])
  expect(run().alternative_of).toBe('the-first')
  finish()
  // One that had said something is a version up there, and what follows below is none.
  turn = await at.turn()
  at.write((sqlite) => {
    sqlite.prepare("UPDATE message_runs SET alternative_of = 'the-first' WHERE state = 'active'").run()
    sqlite.prepare("UPDATE messages SET alternative_of = 'the-first' WHERE author_kind = 'agent' AND streaming = 1").run()
    return []
  }) // prettier-ignore
  text('Above.\n\n')
  await asks('And the date?')
  expect(agents()[0]).toMatchObject({ alternativeOf: 'the-first', goesOn: true })
  expect(agents()[1]).not.toHaveProperty('alternativeOf')
})

const shorten = () => {
  const { job_id: jobId, room_id: roomId } = run()
  return at.write((sqlite, now) => {
    const of = { jobId: jobId ?? roomId, agentId: 'coder', runId: turn.runId, now }
    return noteShortened(sqlite, of, { byYou: false, before: 100 })
  })
}
const lines = () => {
  const { room_id: roomId } = run()
  return at.read((sqlite) => shorteningsOf(sqlite, roomId))
}
const told = (events: readonly DomainEventDraft[], type: string) =>
  events.filter((event) => event.type === type).length

test('a shortening before the first word stands above the first words that follow', async () => {
  shorten()
  const events = await asks('And the date?')
  expect(agents()).toHaveLength(1)
  expect(lines()).toMatchObject([{ messageId: agents()[0]!.id, textAt: 0 }])
  // An open page reads them again.
  expect(told(events, 'session.compacted')).toBe(1)
})

test('a shortening right after a cut counts only what stands below: not what was held back and shown above', async () => {
  text('The key you asked for is api_key:')
  await asks('And the date?')
  shorten()
  expect(lines()).toMatchObject([{ messageId: agents()[1]!.id, textAt: 0 }])
})

test('the phone tells of it once, with the words above when nothing was written after the last message', async () => {
  text('I look.\n\n')
  await asks('And the date?')
  text('It is on the 3rd.\n\n')
  await asks('And the docs?')
  const events = finish('completed', 'It is on the 3rd.')
  const settings = { waits: true, done: true, messages: true, details: true, quiet: { on: false } }
  const notices = events.flatMap((draft) => {
    const event = { ...draft, seq: 1, ts: new Date().toISOString() } as unknown as StreamEvent
    return at.read((sqlite) => noticeOf(sqlite, event, () => settings as never, Date.now())) ?? []
  })
  expect(notices).toHaveLength(1)
  expect(notices[0]!.id).toBe(`message:${agents()[2]!.id}`)
  expect(JSON.stringify(notices)).toContain('It is on the 3rd.')
  expect(JSON.stringify(notices)).not.toContain('I look.')
})
