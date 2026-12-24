import fc from 'fast-check'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { ExchangeAction } from '@score/contract'
import { openTalk, type Talk } from './room-talk-helpers.ts'

// RT.U3-17: a person writes into a room whose agents work, whatever happens to the turns meanwhile.

let talk: Talk
beforeAll(async () => void (talk = await openTalk()))
afterAll(() => talk.close())

const AGENTS = ['lead', 'builder', 'reviewer'] as const
const agent = fc.constantFrom(...AGENTS)
const step = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('say' as const),
      to: fc.constantFrom<string[][]>([], [], ['lead'], ['builder'], ['builder', 'reviewer']),
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('end' as const),
      agent,
      how: fc.constantFrom('done', 'ask one', 'ask two', 'hand on', 'fail'),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('trouble' as const),
      what: fc.constantFrom('refused', 'away'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('stop reply' as const), agent }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('stop job' as const) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('retry' as const), agent }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('restart' as const) }) },
  {
    weight: 1,
    arbitrary: fc.record({ do: fc.constant('delete' as const), pick: fc.nat(20) }),
  },
)
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never

/** A message of the person, for each agent it is for: whether it still has to be given to it. */
interface Sent {
  id: string
  mark: string
  for: Map<string, 'waits' | 'given' | 'dropped'>
}

function actionsOf(how: string, me: string): ExchangeAction[] {
  const others = AGENTS.filter((id) => id !== me)
  const ask = (to: string): ExchangeAction => ({ action: 'ask', to, question: 'Which one?' })
  if (how === 'ask one') return [ask(others[0]!)]
  if (how === 'ask two') return others.map(ask)
  return how === 'hand on' ? [{ action: 'handoff', to: others[0]!, note: 'Go on.' }] : []
}

/** What the tries came upon: a rule about something that never happened would say nothing. */
const seenWays = new Set<string>()

async function run(steps: Step[], routing: 'exchanges' | 'mentions') {
  const roomId = await talk.room(routing)
  const sent: Sent[] = []
  let seen = talk.started.length
  const { sqlite } = talk.db
  const answers = (turnId: string) => {
    const { retry } = sqlite
      .prepare('SELECT alternative_of AS retry FROM message_runs WHERE turn_id = ?')
      .get(turnId) as { retry: string | null }
    const ids = sqlite
      .prepare('SELECT message_id AS id FROM turn_messages WHERE turn_id = ? ORDER BY rowid')
      .all(turnId) as { id: string }[]
    return { retry: retry !== null, ids: ids.map(({ id }) => id) }
  }
  /** Looks at the turns that began since: each has to be the right one, and tell what it has to. */
  const look = () => {
    for (const turn of talk.started.slice(seen)) {
      expect(turn.roomId).toBe(roomId)
      const { retry, ids } = answers(turn.turnId)
      if (retry) continue
      const all = sent.filter((one) => one.for.get(turn.agentId) === 'waits')
      // Nothing goes before the person, and what waits is read together, oldest first; but for what was written after an
      // engine that is away was to begin.
      const waiting = talk.missed.has(turn.turnId) ? all.slice(0, ids.length) : all
      expect(ids.length > 0).toBe(all.length > 0)
      expect(ids).toEqual(waiting.map((one) => one.id))
      const places = waiting.map((one) => turn.input.lastIndexOf(one.mark))
      expect(places).toEqual([...places].sort((a, b) => a - b))
      expect(places).not.toContain(-1)
      for (const one of waiting) one.for.set(turn.agentId, 'given')
      if (ids.length > 1) seenWays.add('several together')
    }
    seen = talk.started.length
  }
  const drop = (agents: readonly string[], of = sent) => {
    for (const one of of)
      for (const id of agents) if (one.for.get(id) === 'waits') one.for.set(id, 'dropped')
  }
  const jobId = () =>
    (sqlite.prepare('SELECT id FROM jobs WHERE room_id = ?').get(roomId) as { id: string }).id
  const url = `/api/rooms/${roomId}/messages`

  for (const [n, one] of steps.entries()) {
    if (one.do === 'say') {
      const mark = `<word ${n}>`
      const id = await talk.say(roomId, `${one.to.map((to) => `@${to} `).join('')}${mark}`)
      const to = one.to.length ? one.to : ['lead']
      sent.push({ id, mark, for: new Map(to.map((name) => [name, 'waits'])) })
    } else if (one.do === 'end') {
      if (!talk.at(one.agent)) continue
      const actions = routing === 'exchanges' ? actionsOf(one.how, one.agent) : []
      await talk.end(one.agent, { fail: one.how === 'fail' }, ...actions)
    } else if (one.do === 'trouble') talk.trouble.push(one.what as 'refused' | 'away')
    else if (one.do === 'stop reply') {
      const at = talk.at(one.agent)
      if (!at) continue
      drop([one.agent])
      talk.working.delete(at.turnId)
      expect((await talk.request('POST', `${url}/reply:${at.turnId}/stop`)).statusCode).toBe(200)
    } else if (one.do === 'stop job') {
      drop(AGENTS)
      for (const { turnId } of talk.working.values()) talk.working.delete(turnId)
      expect((await talk.request('POST', `/api/jobs/${jobId()}/stop`)).statusCode).toBe(200)
    } else if (one.do === 'retry') {
      const last = talk.started.findLast(
        (turn) => turn.roomId === roomId && turn.agentId === one.agent,
      )
      // It may be too late or too early for it: then nothing changes.
      if (last) await talk.request('POST', `${url}/reply:${last.turnId}/retry`)
    } else if (one.do === 'restart') await talk.restart()
    else {
      const chosen = sent[one.pick % (sent.length || 1)]
      if (!chosen) continue
      const { statusCode } = await talk.request('DELETE', `${url}/${chosen.id}`)
      expect([204, 409]).toContain(statusCode)
      if (statusCode === 204) drop(AGENTS, [chosen])
    }
    look()
  }
  // Everybody ends, and what waited goes on by itself.
  talk.trouble.length = 0
  await talk.restart()
  look()
  for (let i = 0; talk.working.size > 0; i++) {
    expect(i).toBeLessThan(60)
    await talk.end([...talk.working.values()][0]!.agentId)
    look()
  }

  expect(
    sqlite
      .prepare("SELECT * FROM message_runs WHERE state IN ('pending', 'active') AND room_id = ?")
      .all(roomId),
  ).toEqual([])
  expect(sent.flatMap((one) => [...one.for.values()])).not.toContain('waits')
  const turns = talk.started
    .filter((turn) => turn.roomId === roomId && !answers(turn.turnId).retry)
    .flatMap(({ turnId, agentId }) => answers(turnId).ids.map((id) => ({ id, agent: agentId })))
  // Exactly one turn for each agent the message is for, none for any other, none after a Stop or a delete.
  for (const one of sent) {
    for (const how of one.for.values()) seenWays.add(how)
    const given = [...one.for].filter(([, state]) => state === 'given').map(([id]) => id)
    expect(turns.filter((turn) => turn.id === one.id).map((turn) => turn.agent).sort()).toEqual(given.sort()) // prettier-ignore
  }
}

const say = (...to: string[]): Step => ({ do: 'say', to })
const done = (who: (typeof AGENTS)[number], how: 'fail' | 'ask one'): Step => ({
  do: 'end',
  agent: who,
  how,
})

test('U3-17a: every message of the person is read by one turn of each agent it is for, before other work, unless stopped or deleted', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 3, maxLength: 14 }),
      fc.constantFrom('exchanges' as const, 'exchanges' as const, 'mentions' as const),
      async (steps, routing) => {
        try {
          await run(steps, routing)
        } catch (error) {
          // The next, smaller try begins in a clean Score.
          await talk.close()
          talk = await openTalk()
          throw error
        }
      },
    ),
    {
      numRuns: 80,
      examples: [
        // The first of two that wait together is taken back: the other one still goes.
        [[say(), say(), say('reviewer'), say(), { do: 'delete', pick: 1 }], 'exchanges'],
        // Found by a person: written during turns that fail, with a question open.
        [[say(), done('lead', 'ask one'), say(), done('lead', 'fail'), say(), done('builder', 'fail')], 'exchanges'], // prettier-ignore
      ],
    },
  )
  expect([...seenWays].sort()).toEqual(['dropped', 'given', 'several together'])
}, 120_000)
