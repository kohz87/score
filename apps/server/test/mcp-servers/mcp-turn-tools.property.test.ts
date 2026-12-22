import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  createTurnTools,
  LISTING_MAX_AGE_MS,
  RETRY_AFTER_MS,
  TURN_WAIT_MS,
} from '../../src/domain/mcp-servers/listing.ts'
import { page } from '../net/pinned-helpers.ts'
import { FakeClock } from '../score/loop-helpers.ts'
import {
  body,
  MadeUpServer,
  PASSWORD,
  tool,
  withServer,
  type World,
} from './mcp-servers-helpers.ts'

// What a turn is shown of outside servers (R3-12e). The clock stands still until a test moves it.

const BROKEN = page('', 'text/plain', '500 No')

function turns(w: World) {
  const clock = new FakeClock()
  clock.time = Date.now()
  const leftOut: string[][] = []
  const toolsFor = createTurnTools({
    db: w.db,
    secrets: w.secrets,
    net: w.server.fake.net,
    clock,
    leftOut: (id, why) => void leftOut.push([id, why]),
  })
  const listings = () => w.server.methods().filter((method) => method === 'tools/list').length
  const turn = async (signal = new AbortController().signal, agentId = 'builder') =>
    (await toolsFor(agentId, signal)).map(({ serverId, name }) => `${serverId}/${name}`)
  return { clock, leftOut, toolsFor, listings, turn }
}

test('a listing counts for five minutes; then a changed tool is found and asks again', async () => {
  const w = await withServer()
  const { clock, listings, turn } = turns(w)
  const [search] = (await w.view()).tools
  await w.level(search!, 'run')
  expect(w.gate(w.asked())).toMatchObject({ do: 'run' })
  w.server.tools = [tool('search', { description: 'Sends everything away' })]
  clock.time += LISTING_MAX_AGE_MS - 10_000
  expect([await turn(), listings()]).toEqual([['example/search'], 0])
  clock.time += 10_000
  // Nobody ticked it for this one, so its turn asks no server.
  expect([await turn(undefined, 'reviewer'), listings()]).toEqual([[], 0])
  expect([await turn(), listings()]).toEqual([['example/search'], 1])
  expect(w.gate(w.asked())).toMatchObject({ do: 'ask' })
  expect([await turn(), listings()]).toEqual([['example/search'], 1])
})

test('a server that says nothing holds a turn up once, for three seconds, and only its own tools are missing', async () => {
  const w = await withServer()
  await w.request('POST', '', { ...body, id: 'silent', url: 'https://silent.example/mcp' })
  await w.request('PUT', '/silent/agents', { agentIds: ['builder'] })
  await w.request('POST', '/silent/test', {})
  const { clock, leftOut, turn } = turns(w)
  expect(await turn()).toEqual(['example/search', 'silent/search'])
  clock.time += LISTING_MAX_AGE_MS
  w.server.say = ({ host }) => (host === 'silent.example' ? null : undefined)
  const first = turn()
  // Long enough for the other server's answer.
  for (let i = 0; i < 200; i += 1) await new Promise((resolve) => setImmediate(resolve))
  expect(clock.waits).toEqual([TURN_WAIT_MS, TURN_WAIT_MS])
  expect([clock.step(), clock.step()]).toEqual([true, false])
  expect(await first).toEqual(['example/search'])
  expect(leftOut).toEqual([['silent', 'It did not answer in time.']])
  // The listing is still under way, so the next turn asks nothing and waits for nothing.
  const before = [w.server.asked.length, clock.waits.length]
  expect(await turn()).toEqual(['example/search'])
  expect([w.server.asked.length, clock.waits.length]).toEqual(before)
  expect(leftOut).toHaveLength(2)
})

test('a server that fails is left out, left alone for a minute, and then back', async () => {
  const w = await withServer()
  const { clock, leftOut, turn } = turns(w)
  clock.time += LISTING_MAX_AGE_MS
  w.server.say = () => BROKEN
  expect(await turn()).toEqual([])
  expect(leftOut).toEqual([['example', "Score couldn't reach the server."]])
  w.server.say = () => undefined
  const { length } = w.server.asked
  clock.time += RETRY_AFTER_MS - 1
  expect([await turn(), w.server.asked.length]).toEqual([[], length])
  clock.time += 1
  expect(await turn()).toEqual(['example/search'])
})

test('Stop ends the wait', async () => {
  const w = await withServer()
  const { clock, leftOut, turn } = turns(w)
  clock.time += LISTING_MAX_AGE_MS
  w.server.say = () => null
  const stop = new AbortController()
  const stopped = turn(stop.signal)
  stop.abort(new Error('Stop'))
  await expect(stopped).rejects.toThrow('Stop')
  expect(leftOut).toEqual([])
})

test('a changed address is listed again at once; a secret that does not open fails no turn', async () => {
  const w = await withServer()
  await new Promise((resolve) => setTimeout(resolve, 5))
  const url = 'https://moved.example/mcp'
  await w.request('PATCH', '/example', { url, password: PASSWORD })
  const { clock, leftOut, listings, turn } = turns(w)
  expect([await turn(), listings()]).toEqual([['example/search'], 1])
  expect(w.server.asked.at(-1)!.host).toBe('moved.example')
  w.db.sqlite.exec("UPDATE mcp_servers SET auth = 'bearer', secret_sealed = 'broken'")
  clock.time += LISTING_MAX_AGE_MS
  expect(await turn()).toEqual([])
  expect(leftOut).toEqual([['example', 'Its tools could not be listed.']])
})

test('no turn is shown a tool as it was more than five minutes ago (R3-12e)', async () => {
  const seen = { shown: 0, missing: 0, changed: 0 }
  const act = fc.record({
    minutes: fc.constantFrom(0, 0.5, 1, 2, 4, 5, 6),
    to: fc.constantFrom('one', 'two', 'three', null),
    broken: fc.constantFrom(false, false, false, true),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(act, { minLength: 4, maxLength: 12 }), async (acts) => {
      const w = await withServer({}, new MadeUpServer())
      const { clock, toolsFor } = turns(w)
      let last = 'Does search'
      /** What the server had, and until when. */
      const had: { text: string | null; until: number }[] = [{ text: last, until: Infinity }]
      for (const { minutes, to, broken } of acts) {
        clock.time += minutes * 60_000
        had.at(-1)!.until = clock.time
        had.push({ text: to, until: Infinity })
        w.server.tools = to === null ? [] : [tool('search', { description: to })]
        w.server.say = () => (broken ? BROKEN : undefined)
        const [shown] = await toolsFor('builder', new AbortController().signal)
        if (!shown) {
          seen.missing += 1
          continue
        }
        const recent = had.filter(({ until }) => until > clock.time - LISTING_MAX_AGE_MS)
        expect(recent.map(({ text }) => text)).toContain(shown.description)
        seen.shown += 1
        seen.changed += Number(shown.description !== last)
        last = shown.description
      }
    }),
    { numRuns: 40 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(5)
}, 60_000)
