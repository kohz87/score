import type { Message } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { isNewer } from '../../routes/chat/page-bound.ts'
import { chatServer, openTab, settle, type ChatServer, type Tab } from './chat-run-helpers.tsx'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const text = (message: Message) => JSON.stringify(message.parts)

/** What must hold of a tab. `settled`: nothing is lost or on its way, so it can be compared with the server. */
function check(tab: Tab, server: ChatServer, settled: boolean) {
  const { items, gaps, later, more } = tab.run()
  expect(new Set(items.map((item) => item.id)).size).toBe(items.length)
  for (let i = 1; i < items.length; i++) expect(isNewer(items[i]!, items[i - 1]!)).toBe(true)
  if (!settled) return
  const live = server.live()
  const at = new Map(live.map((message, index) => [message.id, index]))
  const places = items.map((item) => {
    expect(text(item)).toBe(text(live[at.get(item.id)!]!))
    return at.get(item.id)!
  })
  const marked = (after: Message | undefined, before: Message) =>
    gaps.some(({ above }) => (!after || isNewer(above, after)) && !isNewer(above, before))
  for (let i = 1; i < items.length; i++)
    if (places[i] !== places[i - 1]! + 1) expect(marked(items[i - 1], items[i]!)).toBe(true)
  if (!more && items.length > 0) expect(places[0]).toBe(0)
  // Everything that was read can have been deleted: then the chat says that there is more to load.
  if (!later && live.length > 0 && !(more && items.length === 0))
    expect(items.at(-1)?.id).toBe(live.at(-1)!.id)
}

const tabOf = fc.nat({ max: 2 })
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ say: fc.integer({ min: 1, max: 130 }) }) },
  { weight: 1, arbitrary: fc.record({ say: fc.constant(520) }) },
  { weight: 2, arbitrary: fc.record({ edit: fc.nat() }) },
  { weight: 2, arbitrary: fc.record({ remove: fc.nat() }) },
  { weight: 2, arbitrary: fc.constant('topic' as const) },
  { weight: 2, arbitrary: fc.record({ tab: tabOf, topic: fc.constant(true) }) },
  { weight: 1, arbitrary: fc.constant('forget' as const) },
  { weight: 1, arbitrary: fc.constant('hold' as const) },
  { weight: 2, arbitrary: fc.constant('release' as const) },
  { weight: 4, arbitrary: fc.record({ tab: tabOf, lose: fc.constant(true) }) },
  { weight: 5, arbitrary: fc.record({ tab: tabOf, back: fc.boolean() }) },
  { weight: 5, arbitrary: fc.record({ tab: tabOf, scroll: fc.constantFrom(100, 4_000, 9_500) }) },
  { weight: 3, arbitrary: fc.record({ tab: tabOf, earlier: fc.constant(true) }) },
  { weight: 3, arbitrary: fc.record({ tab: tabOf, load: fc.nat() }) },
)

type Step = typeof step extends fc.Arbitrary<infer T> ? T : never

/** A reader far up in a chat while a topic is away; what comes back doesn't fit in the pages they had. */
const topicBack: Step[] = [
  'topic',
  { tab: 0, scroll: 4_000 },
  ...Array.from({ length: 3 }, () => ({ tab: 0, earlier: true as const })),
  'topic',
]

/** A reader far up loses the connection, and the server can't say what came after the message they held. */
const apart: Step[] = [
  { tab: 0, scroll: 4_000 },
  ...Array.from({ length: 2 }, () => ({ tab: 0, earlier: true as const })),
  'forget',
  { tab: 0, lose: true },
  { say: 130 },
  { tab: 0, back: false },
]

test('deleting a topic leaves the rest of the open chat on the screen, and Undo brings it back, without the stream', async () => {
  const server = chatServer()
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => server.answer(input))
  server.say(40)
  const tab = openTab(server)
  const shown = () => tab.run().items.map(({ id }) => id)
  await settle()
  const all = shown()
  tab.lose()
  await settle(() => tab.topic())
  expect(tab.run().status).toBe('success')
  expect(shown()).toEqual(server.live().map(({ id }) => id))
  expect(shown().length).toBe(30)
  await settle(() => tab.topic())
  expect(shown()).toEqual(all)
  tab.close()
})

test('what a chat shows is a run without a hole, or says where one is, and the reader keeps their place', async () => {
  let holes = 0
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: 300 }),
      fc
        .tuple(
          fc.constantFrom<Step[]>([], [], topicBack, apart),
          fc.array(step, { minLength: 4, maxLength: 16 }),
        )
        .map(([first, steps]): Step[] => [...first, ...steps]),
      fc.nat(),
      async (count, steps, eye) => {
        const server = chatServer()
        vi.stubGlobal('fetch', (input: RequestInfo | URL) => server.answer(input))
        server.say(count)
        const tabs = [openTab(server), openTab(server), openTab(server)]
        await settle()
        let held = false
        const isSettled = (tab: Tab) => tab.online() && !held
        try {
          for (const one of steps) {
            // What each reader who is scrolled up looks at.
            const eyes = tabs.map((tab) => {
              const { items } = tab.run()
              return tab.up() ? items[eye % Math.max(items.length, 1)] : undefined
            })
            await settle(() => {
              if (one === 'topic') return server.topic()
              if (one === 'forget') return server.forget()
              if (one === 'hold' || one === 'release') {
                held = one === 'hold'
                return server[one]()
              }
              if ('say' in one) return server.say(one.say)
              if ('edit' in one) return server.edit(one.edit)
              if ('remove' in one) return server.remove(one.remove)
              const tab = tabs[one.tab]!
              if ('topic' in one) return tab.topic()
              if ('lose' in one) return tab.lose()
              if ('back' in one) return tab.back(one.back)
              if ('scroll' in one) return tab.scroll(one.scroll)
              if ('earlier' in one) return tab.up() ? tab.run().loadEarlier?.() : undefined
              const { gaps, loadGap } = tab.run()
              const gap = gaps[one.load % Math.max(gaps.length, 1)]
              if (gap) loadGap(gap)
            })
            tabs.forEach((tab, i) => {
              check(tab, server, isSettled(tab))
              holes += tab.run().gaps.length
              // What it can't read again can leave the screen: then only the hole is said.
              if (server.forgot()) return
              const seen = eyes[i]
              if (!seen || !tab.up() || !server.live().some(({ id }) => id === seen.id)) return
              expect(tab.run().items.map(({ id }) => id)).toContain(seen.id)
            })
          }
          // In the end everybody can read everything: each hole closes, and the end shows the newest.
          await settle(() => server.release())
          for (const tab of tabs) {
            await settle(() => tab.back(false))
            for (let i = 0; tab.run().gaps.length > 0; i++) {
              expect(i).toBeLessThan(40)
              await settle(() => tab.run().loadGap(tab.run().gaps.at(-1)!))
            }
            await settle(() => tab.scroll(9_500))
            await settle()
            check(tab, server, true)
            expect(tab.run().later).toBeUndefined()
            expect(tab.run().items.length).toBeLessThanOrEqual(200)
          }
        } finally {
          tabs.forEach((tab) => tab.close())
        }
      },
    ),
    { numRuns: 40, examples: [[300, apart, 0]] },
  )
  // The test means nothing if no page ever failed to meet the next.
  expect(holes).toBeGreaterThan(0)
}, 120_000)
