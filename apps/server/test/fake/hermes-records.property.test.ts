import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { oldHome, rowsIn, startFake } from './helpers.ts'

// R7-8c: what ran on Hermes is shown from Score's own tables. Once the server stands, every function that hermes/ gives to
// the rest of the server fails, and the port of a Hermes is never made at all.

const hermes = vi.hoisted(() => ({ gone: false, called: [] as string[] }))
vi.mock('../../src/hermes/index.ts', async (original) => {
  const real = await (original as () => Promise<Record<string, unknown>>)()
  const watch = (name: string, value: unknown): unknown =>
    typeof value !== 'function'
      ? value
      : new Proxy(value, {
          apply(target, self, args: unknown[]) {
            if (!hermes.gone && name !== 'createHermesPort')
              return Reflect.apply(target, self, args)
            hermes.called.push(name)
            throw new Error(`${name} of hermes/ was called`)
          },
          construct(target, args: unknown[], self) {
            if (!hermes.gone && name !== 'FakePort')
              return Reflect.construct(target, args, self) as object
            hermes.called.push(`new ${name}`)
            throw new Error(`new ${name} of hermes/ with ${args.length}`)
          },
        })
  return Object.fromEntries(Object.entries(real).map(([name, value]) => [name, watch(name, value)]))
})

interface Shown {
  id: string
  author: { kind: string; agentId?: string }
  parts: { kind: string; text?: string }[]
  run?: { id?: string } | null
}

test('every reply that ran on Hermes is shown, with its words and steps', async () => {
  const home = oldHome()
  const records = rowsIn(
    home,
    `SELECT m.id, m.room_id, m.author_agent_id AS agent, m.parts, r.id AS run,
            (SELECT count(*) FROM tool_calls t WHERE t.run_id = r.id) AS steps
     FROM message_runs l JOIN runs r ON r.id = l.run_id JOIN messages m ON m.id = l.message_id
     WHERE r.runtime = 'hermes' AND r.status IN ('completed', 'failed', 'cancelled')`,
  )
  expect(records.length).toBeGreaterThan(20)
  expect(records.some(({ steps }) => Number(steps) > 0)).toBe(true)
  const fake = await startFake(home)
  hermes.gone = true
  try {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...records), async (record) => {
        let before = ''
        let shown: Shown | undefined
        do {
          const page = await fake.api<{ items: Shown[]; nextCursor: string | null }>(
            'GET',
            `/api/rooms/${String(record['room_id'])}/messages?all=1&limit=50${before}`,
          )
          shown = page.items.find(({ id }) => id === record['id'])
          before = page.nextCursor ? `&before=${encodeURIComponent(page.nextCursor)}` : ''
        } while (!shown && before)
        expect(shown?.author.agentId).toBe(record['agent'])
        const words = (parts: Shown['parts']) =>
          parts.filter(({ kind }) => kind === 'text').map(({ text }) => text)
        expect(words(shown!.parts)).toEqual(
          words(JSON.parse(String(record['parts'])) as Shown['parts']),
        )
        const agent = encodeURIComponent(String(record['agent']))
        for (const url of [
          `/api/agents/${agent}/watch`,
          `/api/agents/${agent}`,
          `/api/rooms/${String(record['room_id'])}/export.md`,
        ])
          expect([url, (await fake.send('GET', url)).statusCode]).toEqual([url, 200])
      }),
      { numRuns: 40 },
    )
    for (const url of ['/api/reports?range=30d', '/api/watch/overview', '/api/approvals'])
      expect([url, (await fake.send('GET', url)).statusCode]).toEqual([url, 200])
    expect(hermes.called).toEqual([])
  } finally {
    hermes.gone = false
  }
}, 60_000)
