import { afterEach, beforeEach, expect, test } from 'vitest'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { giveUnreadStepIn } from '../../src/domain/exchanges/step-ins.ts'
import {
  MessageRunSchema,
  reserveMessageRun,
  type MessageRun,
} from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import { freezeInput } from '../../src/domain/routing-admission.ts'
import { AGENTS, exchangeHarness } from './exchange-harness.ts'

// RT.U1-17: what the person writes while agents are at work. Every message here is of one millisecond, before the replies, so nothing can be
// told by the clock. The whole way, with the dispatcher: score/person-steps-in.property.test.ts.
let h: ReturnType<typeof exchangeHarness>
let ingest: Ingest
const AT = '2026-10-24T09:00:00.000Z'
beforeEach(() => {
  h = exchangeHarness()
  ingest = createIngest(h.db, { clock: () => Date.parse(AT) })
})
afterEach(async () => {
  await ingest.close()
  h.close()
})

/** The person's message as the route stores it; `to` gets a turn. */
async function post(id: string, text: string, to?: string): Promise<void> {
  await ingest.submit({
    ...{ source: 'rooms', identity: id },
    apply({ sqlite, now }) {
      const parts = [{ kind: 'text' as const, text }]
      const drafts = storeMessage(
        sqlite,
        {
          ...{ id, roomId: 'team', author: { kind: 'you' }, to: to ? [to] : [], parts },
          ...{ createdAt: now, streaming: false, refs: [] },
        },
        now,
      )
      if (to)
        reserveMessageRun(
          sqlite,
          {
            ...{ parentMessageId: id, roomId: 'team', agentId: to, chainId: id, hop: 0 },
            ...{ input: text, agents: AGENTS },
          },
          now,
        )
      return drafts
    },
  })
}
const turnOf = (parent: string): MessageRun =>
  MessageRunSchema.parse(
    h.db.sqlite.prepare('SELECT * FROM message_runs WHERE parent_message_id = ?').get(parent),
  )
async function told(parent: string): Promise<string> {
  await freezeInput(ingest, turnOf(parent))
  return turnOf(parent).admission_input!
}
const times = (text: string, word: string) => text.split(word).length - 1

test('U17-c: a message between a turn’s input and the start of its reply is told to that agent’s next turn, once', async () => {
  await post('m-1', 'Begin <one>', 'builder')
  expect(await told('m-1')).not.toContain('<two>')
  await post('m-2', 'Also this <two>')
  h.finish(h.start('builder'), 'Done.')
  await post('m-3', 'Go on <three>', 'builder')
  const next = await told('m-3')
  expect(['<one>', '<two>', '<three>'].map((word) => times(next, word))).toEqual([0, 1, 1])
  h.finish(h.start('builder'), 'Done.')
  await post('m-4', 'And on', 'builder')
  expect(await told('m-4')).not.toMatch(/<(one|two|three)>/)
})

test('U17-c: a message that waits as a turn of its own is not told to that agent before; others see it', async () => {
  await post('m-1', 'First <one>', 'builder')
  await post('m-2', 'Second <two>', 'builder')
  await post('m-3', 'Third <three>', 'reviewer')
  expect(await told('m-1')).not.toContain('<two>')
  expect(times(await told('m-3'), '<two>')).toBe(1)
  h.finish(h.start('builder'), 'Done.')
  expect(times(await told('m-2'), '<two>')).toBe(1)
})

test('U17-d: a message that no turn has read goes to the lead when the work has ended, once, and one that was read doesn’t', async () => {
  const give = () => {
    const job = { id: h.job(), roomId: 'team', agents: AGENTS }
    return h.db.tx((sqlite) => giveUnreadStepIn(sqlite, job, null, AT))?.agentId ?? null
  }
  await post('m-1', 'Begin', 'builder')
  await post('m-2', 'Read by it')
  expect(await told('m-1')).toContain('Read by it')
  expect(give()).toBeNull()
  const running = h.start('builder')
  await post('m-3', '/assign @builder A task')
  await post('m-4', 'Read by nobody')
  expect(give()).toBeNull()
  h.finish(running, 'Done.')
  // The end of the turn gave it, as nothing else was to come.
  expect(turnOf('m-4')).toMatchObject({ agent_id: 'lead', hop: 0, input: 'Read by nobody' })
  expect(give()).toBeNull()
  h.finish(h.start('lead'), 'Seen.')
  expect(give()).toBeNull()
  expect(h.db.sqlite.prepare('SELECT count(*) AS n FROM message_runs').get()).toEqual({ n: 2 })
})
