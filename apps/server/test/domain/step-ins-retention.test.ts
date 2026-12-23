import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { MessageRunSchema, reserveMessageRun } from '../../src/domain/message-runs.ts'
import { storeMessage } from '../../src/domain/rooms.ts'
import { freezeInput } from '../../src/domain/routing-admission.ts'
import { createIngest, retireIngestKeys, type Ingest } from '../../src/hub/index.ts'
import { AGENTS, exchangeHarness, type Harness, type Running } from './exchange-harness.ts'

// RT.U3-9: whether a turn has read what the person wrote is told by keys of `ingest_keys`, which are cleaned up every hour. A
// message must reach the agents in the same way whenever that happens and however long a turn takes.

const AT = Date.parse('2026-10-24T09:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
let h: Harness
let ingest: Ingest
const begin = () => {
  h = exchangeHarness()
  ingest = createIngest(h.db, { clock: () => AT })
}
const end = async () => {
  await ingest.close()
  h.close()
}
beforeEach(begin)
afterEach(end)

async function post(id: string, to?: string): Promise<void> {
  await ingest.submit({
    ...{ source: 'rooms', identity: id },
    apply({ sqlite, now }) {
      const parts = [{ kind: 'text' as const, text: `<${id}>` }]
      const author = { kind: 'you' as const }
      const message = { id, roomId: 'team', author, to: to ? [to] : [], parts, createdAt: now, streaming: false, refs: [] } // prettier-ignore
      const drafts = storeMessage(sqlite, message, now)
      const turn = { parentMessageId: id, roomId: 'team', chainId: id, hop: 0, input: `<${id}>` }
      if (to) reserveMessageRun(sqlite, { ...turn, agentId: to, agents: AGENTS }, now)
      return drafts
    },
  })
}
/** The next turn of an agent is given its input: gives the messages that stand in it. */
async function told(agentId: string): Promise<string[]> {
  const row = () =>
    h.db.sqlite
      .prepare(`SELECT * FROM message_runs WHERE agent_id = ? AND state = 'pending' ORDER BY rowid`)
      .get(agentId)
  await freezeInput(ingest, MessageRunSchema.parse(row()))
  return MessageRunSchema.parse(row()).admission_input!.match(/<m-\d+>/g) ?? []
}
const sweep = (days: number) => retireIngestKeys(h.db, { now: AT + days * DAY })
const waiting = () => h.pending().map((turn) => [turn.agent_id, turn.input])
const keys = () => h.db.sqlite.prepare(`SELECT count(*) AS n FROM ingest_keys`).get()!['n']

test('a message that the person writes into a turn of more than a day goes to the lead when it ends', async () => {
  await post('m-1', 'builder')
  await told('builder')
  const turn = h.start('builder')
  await post('m-2')
  sweep(2)
  h.finish(turn, 'Done.')
  expect(waiting()).toEqual([['lead', '<m-2>']])
})

test('one that another turn has read, and that has ended since, is given to nobody again', async () => {
  await post('m-1', 'builder')
  await told('builder')
  const long = h.start('builder')
  await post('m-2')
  await post('m-3', 'reviewer')
  expect(await told('reviewer')).toContain('<m-2>')
  h.finish(h.start('reviewer'), 'Seen.')
  sweep(2)
  h.finish(long, 'Done.')
  expect(waiting()).toEqual([])
})

test('what an agent’s last turn missed is told to its next one, also days later, and then the keys go', async () => {
  await post('m-1', 'builder')
  await told('builder')
  await post('m-2')
  h.finish(h.start('builder'), 'Done.')
  await told('lead')
  h.finish(h.start('lead'), 'Seen.')
  sweep(5)
  await post('m-3', 'builder')
  expect(await told('builder')).toEqual(['<m-2>', '<m-3>'])
  h.finish(h.start('builder'), 'Done.')
  sweep(10)
  expect(keys()).toBe(0)
})

test('U3-9a: with a clean-up at any moment every turn is told the same as without one', async () => {
  const act = fc.oneof(
    fc.record({ do: fc.constant('post' as const), to: fc.option(fc.constantFrom('builder', 'reviewer', 'lead')) }), // prettier-ignore
    fc.record({ do: fc.constantFrom('tell' as const, 'end' as const), who: fc.constantFrom('builder', 'reviewer', 'lead') }), // prettier-ignore
  )
  const play = async (
    acts: { what: typeof act extends fc.Arbitrary<infer T> ? T : never; days: number }[],
    cleans: boolean,
  ) => {
    const seen: unknown[] = []
    const running = new Map<string, Running>()
    let n = 0
    for (const { what, days } of acts) {
      if (cleans && days > 0) sweep(days)
      if (what.do === 'post') await post(`m-${++n}`, what.to ?? undefined)
      else if (what.do === 'end') {
        const turn = running.get(what.who)
        if (!turn) continue
        running.delete(what.who)
        h.finish(turn, 'Done.')
        seen.push(waiting())
      } else if (!running.has(what.who) && waiting().some(([agent]) => agent === what.who)) {
        seen.push([what.who, await told(what.who)])
        running.set(what.who, h.start(what.who))
      }
    }
    await end()
    begin()
    return seen
  }
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ what: act, days: fc.constantFrom(0, 0, 0.5, 2, 9) }), { maxLength: 25 }),
      async (acts) => {
        expect(await play(acts, true)).toEqual(await play(acts, false))
      },
    ),
    { numRuns: 60 },
  )
}, 60_000)
