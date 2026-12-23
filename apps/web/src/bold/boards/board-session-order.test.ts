import type { BoardChange } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { addedTogether, deletedTogether, dropped } from './board-group.ts'
import { acted, connectedBy, type BoardModel } from './board-model.ts'
import { GRIPS, resized, type Grip } from './board-size.ts'
import { Browser, settle } from './board-test-browser.ts'
import { testCard, testImage, TestBoard } from './board-test-server.ts'
import type { BoardView } from './board-view.ts'

// What a person does right after an undo, or right before they leave (RT.U2-9): in the order they did it, and nothing lost.

async function start(...cards: ReturnType<typeof testCard>[]) {
  const server = new TestBoard()
  for (const item of cards) server.act({ type: 'add', item })
  const browser = new Browser(server)
  server.onChange = (change) => browser.inbox.push(change)
  await browser.answer()
  return { server, browser }
}
/** Lets everything through until nothing waits. */
async function rest(browser: Browser) {
  for (let round = 0; round < 20; round++) {
    while (browser.open.length) await browser.answer()
    while (browser.inbox.length) await browser.hear(0, false)
    await browser.tick()
  }
}
const kinds = (server: TestBoard) => server.history.map(({ change }) => change.type)

test('a card that was deleted, brought back and moved at once is where it was put (U2-9a)', async () => {
  const card = testCard({ x: 100, y: 100 })
  const { server, browser } = await start(card)
  const { session } = browser
  session.act((model) => acted(model, { type: 'delete', id: card.id }))
  session.undo(() => {})
  session.act((model) => acted(model, { type: 'move', id: card.id, x: 700, y: 300 }))
  expect(session.getSnapshot().view!.byId.get(card.id)).toMatchObject({ x: 700, y: 300 })
  await rest(browser)
  expect(server.copy.items.get(card.id)).toMatchObject({ x: 700, y: 300 })
  expect(session.getSnapshot().model!).toMatchObject({ waiting: [], notice: null })
})

test('two cards that are connected, let go and connected again at once are connected (U2-9a)', async () => {
  for (const sent of [true, false]) {
    const [a, b] = [testCard(), testCard({ x: 400 })]
    const { server, browser } = await start(a, b)
    const { session } = browser
    if (!sent) browser.online = false
    session.act((model) => connectedBy(model, a.id, b.id))
    session.undo(() => {})
    session.act((model) => connectedBy(model, a.id, b.id))
    await settle()
    expect(session.getSnapshot().view!.links).toHaveLength(1)
    browser.online = true
    await rest(browser)
    expect(server.copy.links.size).toBe(1)
    expect(session.getSnapshot().view!.links).toHaveLength(1)
  }
})

test('a large paste that was left on its way is taken back whole by whoever returns (U2-9b)', async () => {
  const { server, browser } = await start()
  const cards = Array.from({ length: 120 }, (_, at) => testCard({ x: at }))
  browser.session.act((model) => addedTogether(model, { cards, links: [] }))
  browser.session.stop()
  browser.enter()
  // The board arrives before the answers to what the page before had sent.
  await browser.answer(browser.open.length - 1)
  expect(browser.session.getSnapshot().view!.items).toHaveLength(120)
  browser.session.undo(() => {})
  await rest(browser)
  expect(server.copy.items.size).toBe(0)
  expect(browser.session.getSnapshot().model!.waiting).toEqual([])
})

test('an image that arrives after the page was left is sent until it gets through (U2-9c)', async () => {
  const { server, browser } = await start()
  const { session } = browser
  session.stop()
  browser.online = false
  const image = testCard()
  session.act((model) => acted(model, { type: 'add', item: image }))
  while (browser.open.length) await browser.answer()
  browser.online = true
  await rest(browser)
  expect([...server.copy.items.keys()]).toEqual([image.id])
  expect(browser.timers.size).toBe(0)
})

test('a board that is deleted while it loads isn’t shown as if it were there (U2-9d)', async () => {
  const server = new TestBoard()
  const browser = new Browser(server)
  browser.listener!({
    ...{ seq: 1, ts: '2026-12-23T08:00:00.000Z', type: 'board.upserted' },
    data: { id: server.id, name: server.name, deleted: true },
  })
  await browser.answer()
  expect(browser.session.getSnapshot().phase).toBe('deleted')
})

test('on a full board a paste says that it is full, not that somebody deleted a card (U2-9e)', async () => {
  const { server, browser } = await start()
  const cards = [testCard(), testCard({ x: 400 })]
  const full = 'This board is full: it holds 2,000 cards. Delete some or start another board.'
  const send = server.send.bind(server)
  server.send = (requests, by) => {
    const { seq, results } = send(
      requests.filter(({ change }: { change: BoardChange }) => change.type !== 'add'),
      by,
    )
    const others = results.values()
    return {
      seq,
      results: requests.map(({ change }) =>
        change.type === 'add' ? { status: 'refused' as const, reason: full } : others.next().value!,
      ),
    }
  }
  browser.session.act((model) =>
    addedTogether(model, { cards, links: [{ from: cards[0]!.id, to: cards[1]!.id }] }),
  )
  await rest(browser)
  expect(browser.session.getSnapshot().model!.notice).toBe(full)
  expect(kinds(server)).toEqual([])
})

const act = fc.record({
  does: fc.constantFrom(
    ...(['move', 'delete', 'connect', 'layer', 'undo', 'undo', 'pull', 'pull'] as const),
  ),
  a: fc.nat(3),
  b: fc.nat(3),
  /** What the connection does after it: nothing, one answer, one event, or the last answer is lost. */
  then: fc.constantFrom(...(['', '', 'answer', 'hear', 'lose', 'tick'] as const)),
})
test('a slow connection changes nothing about what one person’s acts and undos come to (U2-9a)', async () => {
  let undone = 0
  await fc.assert(
    fc.asyncProperty(fc.array(act, { minLength: 3, maxLength: 25 }), async (acts) => {
      const cards = [0, 1, 2].map((at) => testCard({ x: at * 200, y: 500 }))
      cards.push(testImage({ x: 700, y: 500 }))
      const boards = []
      // What the person did when everything was answered at once is done again on a slow connection.
      const done: ((session: Browser['session']) => void)[] = []
      const doing = (
        does: (typeof acts)[number]['does'],
        a: string,
        b: string,
        at: number,
        seen: BoardView,
      ) => {
        const there = [...new Set([a, b])].filter((id) => seen.byId.has(id))
        const places = new Map(there.map((id, nth) => [id, { x: at * 10 + nth, y: 7 }]))
        const undo = (session: Browser['session']) => session.undo(() => undone++)
        const model = (change: (now: BoardModel) => BoardModel) => (session: Browser['session']) =>
          session.act(change)
        if (does === 'undo') return undo
        if (does === 'delete') return model((now) => deletedTogether(now, new Set(there)))
        if (does === 'layer' && there.length) {
          const to = at % 2 ? ('front' as const) : ('back' as const)
          return model((now) => acted(now, { type: 'layer', id: there[0]!, to }))
        }
        // One pull is one step, however many follow each other (RT.U2-10).
        const card = seen.byId.get(a)
        if (does === 'pull' && card) {
          const grip: Grip = GRIPS[(at + b.length + a.charCodeAt(a.length - 1)) % 8]!
          const by = { x: at * 7 - 40, y: 30 - at * 5 }
          const pull = resized(card, grip, by, { image: card.image, keep: at % 3 === 0 })
          const from = new Map([[a, card]])
          return model((now) => dropped({ ...now, drag: { id: a, ...pull } }, from))
        }
        // Two at least: one card that is moved again before it was sent makes one act of the two moves.
        if (there.length < 2) return () => {}
        if (does === 'connect') return model((now) => connectedBy(now, a, b))
        return model((now) => dropped({ ...now, drag: { places } }, new Map()))
      }
      for (const slow of [false, true]) {
        const { server, browser } = await start(...cards)
        const { session } = browser
        for (const [at, { does, a, b, then }] of acts.entries()) {
          if (!slow)
            done.push(doing(does, cards[a]!.id, cards[b]!.id, at, session.getSnapshot().view!))
          done[at]!(session)
          if (!slow) await rest(browser)
          else if (then === 'answer') await browser.answer(at)
          else if (then === 'hear') await browser.hear(at, false)
          else if (then === 'tick') await browser.tick()
          else if (then === 'lose') {
            browser.lose = true
            await browser.answer(at)
            browser.lose = false
          }
        }
        await rest(browser)
        const { byId, links, items } = session.getSnapshot().view!
        expect(session.getSnapshot().model!.waiting).toEqual([])
        expect(byId.size).toBe(server.copy.items.size)
        boards.push({
          cards: [...items]
            .sort((a, b) => a.rank - b.rank)
            .map(({ item: { id, x, y, w, h } }) => [id, x, y, w, h]),
          links: links.map(({ from, to }) => `${from} ${to}`).sort(),
        })
      }
      expect(boards[1]).toEqual(boards[0])
    }),
    { numRuns: 400 },
  )
  expect(undone).toBeGreaterThan(100)
}, 60_000)
