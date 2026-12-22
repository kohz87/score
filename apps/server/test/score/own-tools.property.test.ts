import fc from 'fast-check'
import { expect, test } from 'vitest'
import { engineSuite } from './engine-helpers.ts'
import { ownWorld, type OwnWorld } from './own-tools-helpers.ts'

engineSuite()

type Step =
  | { do: 'call'; name: string; args: Record<string, unknown> }
  | { do: 'switch'; change: { enabled?: boolean; writesEnabled?: boolean } }
  | { do: 'knowledge'; on: boolean }
  | { do: 'sql'; sql: string }

const text = fc.oneof(
  fc.constantFrom('hello', 'token: abcdefgh12345678', '@lead look', 'a\0b', 'é'.repeat(5000), ''),
  fc.string({ maxLength: 30 }),
)
const room = fc.constantFrom('plans', 'notes', 'secret', 'nowhere')
const path = fc.constantFrom('a.md', 'plans/b.md', '../out.md', '.git/config', 'none.md')
const call = fc.oneof(
  fc.record({ name: fc.constant('rooms.list'), args: fc.constant({}) }),
  fc.record({ name: fc.constant('rooms.post'), args: fc.record({ roomId: room, text }) }),
  fc.record({
    name: fc.constant('knowledge.search'),
    args: fc.record({ query: fc.constantFrom('hello', 'look', ''), limit: fc.integer() }),
  }),
  fc.record({ name: fc.constant('knowledge.read'), args: fc.record({ path }) }),
  fc.record({
    name: fc.constant('knowledge.write'),
    args: fc.record(
      { path, body: text, expectedEtag: fc.constantFrom(null, 'current', 'old') },
      { requiredKeys: ['path', 'body'] },
    ),
  }),
)
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 12, arbitrary: call.map((one) => ({ do: 'call' as const, ...one })) },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('switch' as const),
      change: fc.record({ enabled: fc.constant(true), writesEnabled: fc.boolean() }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.constant({ do: 'switch' as const, change: { enabled: false } }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('knowledge' as const), on: fc.boolean() }) },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(
        "UPDATE rooms SET archived = 1 WHERE id = 'notes'",
        `UPDATE rooms SET members = '["lead"]' WHERE id = 'plans'`,
        // One place is left of the thirty of an hour.
        `INSERT INTO mcp_posts (agent_id, tool, at)
       WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 29)
       SELECT 'builder', 'rooms.post', 1000 * unixepoch('2026-12-22T00:00:00Z') FROM n`,
      )
      .map((sql) => ({ do: 'sql' as const, sql })),
  },
)

/** An answer without what differs by nature: a message's id, and Git's commit. */
const plain = (value: string) =>
  value.replace(/"messageId":"[^"]+"/, '"messageId"').replace(/"(?:commit|sha)":"[^"]+"/g, '')

async function change(world: OwnWorld, one: Exclude<Step, { do: 'call' }>) {
  if (one.do === 'switch') world.access.patch('builder', one.change)
  else if (one.do === 'knowledge') world.handlers.knowledge!.setAgentEnabled('builder', one.on)
  else world.db.sqlite.exec(one.sql)
}

test('R3-10b: the same calls by both ways in give the same answers and leave the same behind', async () => {
  let good = 0
  let refused = 0
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 12 }), async (steps) => {
      const [engine, mcp] = await Promise.all([ownWorld(), ownWorld()])
      try {
        for (const one of steps) {
          if (one.do !== 'call') {
            await Promise.all([change(engine, one), change(mcp, one)])
            continue
          }
          const args = { ...one.args }
          if (args['expectedEtag'] === 'current')
            args['expectedEtag'] = await engine.vault
              .readNote(String(args['path']))
              .then((note) => note.etag)
              .catch(() => 'none')
          const [a, b] = await Promise.all([engine.own(one.name, args), mcp.mcp(one.name, args)])
          expect(a.state, `${one.name}: ${a.text} / ${b.text}`).toBe(b.state)
          if (a.state === 'ok') {
            good += 1
            const answer = JSON.parse(a.text) as { content?: unknown }
            expect(plain(JSON.stringify(answer.content ?? answer))).toBe(plain(b.text))
          } else {
            refused += 1
            // The SDK words a wrong argument in its own way.
            if (!b.text.includes('-32602')) expect(a.text).toBe(b.text)
          }
        }
        expect(engine.posts()).toEqual(mcp.posts())
        expect(engine.slots()).toEqual(mcp.slots())
        expect(await engine.notes()).toEqual(await mcp.notes())
        expect(engine.errors).toEqual([])
      } finally {
        await Promise.all([engine.close(), mcp.close()])
      }
    }),
    { numRuns: 15 },
  )
  // The cases are worth something: many of each.
  expect(good).toBeGreaterThan(15)
  expect(refused).toBeGreaterThan(15)
})

test('R3-10a: whatever fields a model adds, the effect is the caller’s own or none', async () => {
  const world = await ownWorld()
  const extra = fc.dictionary(
    fc.constantFrom(
      ...['agentId', 'agent_id', 'capability', 'jobId', 'commandId', 'as', 'runId', 'via'],
      ...['author', '__proto__', 'constructor', 'roomID'],
    ),
    fc.constantFrom('lead', 'reviewer', 'mcp', 'you'),
    { maxKeys: 3 },
  )
  let effects = 0
  try {
    // Someone else may do the same: a mix-up would show as their name.
    world.access.patch('lead', { enabled: true, writesEnabled: true })
    await fc.assert(
      fc.asyncProperty(extra, fc.constantFrom('plans', 'secret'), async (fields, roomId) => {
        world.db.sqlite.exec('DELETE FROM mcp_posts')
        const before = world.posts().length
        const args: Record<string, unknown> = { roomId, text: 'hello' }
        for (const [name, value] of Object.entries(fields))
          Object.defineProperty(args, name, { value, enumerable: true })
        const answer = await world.own('rooms.post', args)
        const added = world.posts().slice(before)
        const allowed = Object.keys(fields).length === 0 && roomId === 'plans'
        expect(answer.state).toBe(allowed ? 'ok' : 'error')
        expect(added).toHaveLength(allowed ? 1 : 0)
        effects += added.length
        for (const row of added)
          expect(JSON.parse(row)).toMatchObject({ author_agent_id: 'builder', room_id: 'plans' })
        for (const slot of world.slots().posts) expect(slot['agent_id']).toBe('builder')
      }),
      // A schema that isn't strict would drop this name without a word.
      {
        numRuns: 60,
        examples: [[JSON.parse('{"__proto__":"lead"}') as Record<string, string>, 'plans']],
      },
    )
    expect(effects).toBeGreaterThan(3)
  } finally {
    await world.close()
  }
})
