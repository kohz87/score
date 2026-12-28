import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { screens, SITE, use } from './world.ts'

// LW-s1: whatever an agent asks, its screen shows only its own app, and after the end of its turn nothing of it runs.

let s: Awaited<ReturnType<typeof screens>>
afterEach(() => s.close())

const path = fc.oneof(
  fc.constantFrom('/', '/orders/new', '/sign-in', '//outside.example/', '/\\outside.example', 'http://outside.example/', '/@outside.example', '/..//outside.example', '\t//x.example', 'javascript:1', '/%2f/x', '/#x', '/?to=http://x.example'), // prettier-ignore
  fc.string({ maxLength: 20 }).map((text) => `/${text}`),
)
const call = fc.oneof(
  path.map((path) => ['open', { path }] as const),
  fc.boolean().map((picture) => ['look', { picture }] as const),
  fc.integer({ min: 1, max: 6 }).map((n) => ['click', { ref: `e${n}` }] as const),
  fc.constantFrom(['back', {}] as const, ['key', { key: 'Enter' }] as const),
  fc.integer({ min: 320, max: 1920 }).map((width) => ['size', { width, height: 800 }] as const),
)

test('any calls of one agent, cut off anywhere', async () => {
  s = await screens()
  await fc.assert(
    fc.asyncProperty(
      fc.array(call, { maxLength: 8 }),
      fc.nat(8),
      fc.boolean(),
      async (calls, cut, bySwitch) => {
        const turn = s.begin()!
        const end = () => (bySwitch ? s.made.stop('atlas').then(() => turn.end()) : turn.end())
        const asked: Promise<unknown>[] = []
        let ended: Promise<void> | null = null
        for (const [n, [name, input]] of calls.entries()) {
          if (n === cut) ended = end()
          asked.push(use(turn, name, input))
        }
        await Promise.all(asked)
        const pages = s.sqlite.prepare("SELECT json_extract(payload, '$.url') AS url FROM watch_frames").all() // prettier-ignore
        for (const { url } of pages)
          if (url) expect(String(url) === SITE || String(url).startsWith(`${SITE}/`)).toBe(true)
        expect(s.running.most).toBeLessThanOrEqual(1)
        expect(s.desks.running().filter((id) => id !== 'atlas')).toEqual([])
        await (ended ?? end())
        expect([s.running.now, s.desks.running(), s.made.appRuns(s.w.id)]).toEqual([0, [], false])
      },
    ),
    { numRuns: 60 },
  )
}, 60_000)
