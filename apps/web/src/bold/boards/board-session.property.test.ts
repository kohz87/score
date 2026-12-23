import type { BoardAuthor } from '@score/contract'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { clipOf, freshClip } from './board-clip.ts'
import { addedTogether, dropped } from './board-group.ts'
import { acted, begun, connectedBy, ended, typing } from './board-model.ts'
import { GRIPS, resized } from './board-size.ts'
import { Browser, settle } from './board-test-browser.ts'
import { agentOf, testCard, testImage, TestBoard } from './board-test-server.ts'

// Two browsers on one scripted server: requests that wait, fail or lose their answer, events late or twice, pages that are
// left and opened again. In the end both have the server's board.

const nat = fc.nat({ max: 999 })
const steps = fc.array(
  fc.record({
    who: fc.nat({ max: 1 }),
    does: fc.oneof(
      {
        weight: 5,
        arbitrary: fc.constantFrom(...(['add', 'text', 'move', 'connect', 'delete'] as const)),
      },
      {
        weight: 3,
        arbitrary: fc.constantFrom(...(['image', 'size', 'paste', 'paste', 'nudge both'] as const)),
      },
      { weight: 6, arbitrary: fc.constantFrom(...(['answer', 'hear', 'hear twice'] as const)) },
      { weight: 1, arbitrary: fc.constantFrom(...(['lose', 'cut', 'back'] as const)) },
      { weight: 1, arbitrary: fc.constantFrom(...(['tick', 'leave'] as const)) },
      { weight: 3, arbitrary: fc.constantFrom(...(['undo', 'nudge', 'grow'] as const)) },
    ),
    a: nat,
    b: nat,
  }),
  { minLength: 20, maxLength: 70 },
)

/** What stands on the board of somebody else's: their cards, and the texts, places and layers that they set last. */
function ofOthers({ copy, history }: TestBoard, me: BoardAuthor) {
  const undone = new Set(history.map(({ undoes }) => undoes))
  const others = history.filter(
    ({ by, seq, undoes }) => by.id !== me.id && undoes === null && !undone.has(seq),
  )
  return [
    ...[...copy.items.values()].filter(({ by }) => by.id !== me.id).map(({ id, by }) => [id, by]),
    ...[...copy.links.values()].filter(({ by }) => by.id !== me.id),
    ...others.flatMap(({ change, seq }) => {
      if (change.type !== 'move' && change.type !== 'text' && change.type !== 'size') return []
      const item = copy.items.get(change.id)
      // A size may set the place as well, and a move may come after it that doesn't touch the size.
      const later = history.some(
        (one) =>
          one.seq > seq &&
          'id' in one.change &&
          one.change.id === change.id &&
          (one.change.type === change.type ||
            (change.type === 'move' && one.change.type === 'size' && one.change.x !== undefined)),
      )
      if (later || !item) return []
      if (change.type === 'size') return [[item.id, item.w, item.h]]
      return [change.type === 'move' ? [item.id, item.x, item.y] : [item.id, item.text]]
    }),
  ]
}

test('two browsers end up with the same board, whatever is lost, late, doubled, left or taken back', async () => {
  let took = 0
  let whole = 0
  await fc.assert(
    fc.asyncProperty(steps, async (list) => {
      const server = new TestBoard()
      server.act({ type: 'add', item: testCard() })
      const browsers = [new Browser(server), new Browser(server, agentOf('two'))]
      server.onChange = (change) => {
        for (const browser of browsers) if (browser.online) browser.inbox.push(change)
      }
      /** The last text each browser saved for a card. */
      const typed = new Map<string, string>()
      let count = 0
      const saved = (who: number, id: string) => `${who} ${id}`
      // U2-5c: an undo names a change of one's own, and leaves what the other has done.
      const { undo } = server
      server.undo = (request, by = agentOf('nobody')) => {
        const before = ofOthers(server, by)
        const answer = undo.call(server, request, by)
        const seqs = 'seqs' in request ? request.seqs : 'seq' in request ? [request.seq] : []
        expect(seqs.length).toBeGreaterThan(0)
        for (const seq of seqs) expect(server.history[seq - 1]?.by).toEqual(by)
        whole += seqs.length > 1 ? 1 : 0
        const after = ofOthers(server, by)
        for (const thing of before) expect(after).toContainEqual(thing)
        took += answer.undone.length
        return answer
      }

      for (const { who, does, a, b } of list) {
        const browser = browsers[who]!
        const { view } = browser.session.getSnapshot()
        const card = view?.items[a % (view.items.length || 1)]?.item
        const other = view?.items[b % (view.items.length || 1)]?.item
        const { session } = browser
        if (does === 'answer') await browser.answer(a)
        else if (does === 'hear' || does === 'hear twice') await browser.hear(a, does !== 'hear')
        else if (does === 'tick') await browser.tick()
        else if (does === 'lose') {
          browser.lose = true
          await browser.answer(a)
          browser.lose = false
        } else if (does === 'cut') {
          browser.online = false
          browser.inbox = []
        } else if (does === 'back') {
          browser.online = true
          browser.control?.()
        } else if (does === 'leave') {
          session.stop()
          browser.enter()
        } else if (does === 'add')
          session.act((model) => acted(model, { type: 'add', item: testCard({ x: a, y: b }) }))
        else if (does === 'image')
          session.act((model) => acted(model, { type: 'add', item: testImage({ x: a, y: b }) }))
        else if (does === 'undo') {
          const now = session.getSnapshot().model
          const last = now?.acts.findLast(({ undoId }) => undoId === undefined)?.changeId
          const { change } =
            [...(now?.waiting ?? []), ...server.history].find((one) => one.changeId === last) ?? {}
          session.undo(() => {})
          // A text that the person takes back themselves isn't lost.
          if (change?.type === 'text' && typed.get(saved(who, change.id)) === change.text)
            typed.delete(saved(who, change.id))
        } else if (!card || !other) continue
        else if (does === 'paste') {
          const clip = clipOf(view!, new Set([card.id, other.id]))
          session.act((model) => addedTogether(model, freshClip(clip, { x: a, y: b }, [])))
        } else if (does === 'size')
          session.act((model) => {
            const by = { x: a - 500, y: b - 500 }
            const pull = resized(card, GRIPS[(a + b) % 8]!, by, {
              image: card.image,
              keep: b % 3 < 1,
            })
            return dropped({ ...model, drag: { id: card.id, ...pull } }, new Map([[card.id, card]]))
          })
        else if (does === 'grow') {
          const by = b % 2 ? 20 : -20
          const pull = resized(card, b % 4 < 2 ? 'e' : 's', { x: by, y: by }, { image: card.image })
          session.resize({ id: card.id, ...pull }, card, () => {})
        } else if (does === 'nudge both')
          session.nudge([card.id, other.id], { x: b % 2 ? 10 : -10, y: 10 }, () => {})
        else if (does === 'nudge') session.nudge([card.id], { x: b % 2 ? 10 : -10, y: 0 }, () => {})
        else if (does === 'text') {
          const text = `typed ${++count}`
          const asks = session.getSnapshot().model!.questions.some(({ id }) => id === card.id)
          session.act((model) => ended(typing(begun(model, card), text)))
          if (!asks) typed.set(saved(who, card.id), text)
        } else if (does === 'move')
          session.act((model) => acted(model, { type: 'move', id: card.id, x: a, y: b }))
        else if (does === 'connect') session.act((model) => connectedBy(model, card.id, other.id))
        else if (does === 'delete' && b % 3 === 0) {
          session.act((model) => acted(model, { type: 'delete', id: card.id }))
          typed.delete(saved(who, card.id))
        }
      }

      for (const browser of browsers) {
        browser.online = true
        browser.control?.()
      }
      for (let round = 0; round < 40; round++)
        for (const browser of browsers) {
          await browser.tick()
          while (browser.open.length) await browser.answer()
          while (browser.inbox.length) await browser.hear(0, false)
        }
      const { items, links } = server.copy
      const texts = new Set(
        server.history.flatMap(({ change }) => (change.type === 'text' ? [change.text] : [])),
      )
      browsers.forEach((browser, who) => {
        const { phase, model, trouble } = browser.session.getSnapshot()
        expect({ phase, trouble, waiting: model!.waiting }).toEqual({
          ...{ phase: 'ready', trouble: false, waiting: [] },
        })
        expect(model!.server.seq).toBe(server.copy.seq)
        expect(new Map(model!.server.items)).toEqual(items)
        expect(new Map(model!.server.links)).toEqual(links)
        // Nothing waits to be taken back, and each act that can still be is one's own.
        for (const { seq, undoId, changeId } of model!.acts) {
          expect(undoId).toBeUndefined()
          expect(server.history[seq! - 1]).toMatchObject({ by: browser.by, changeId })
        }
        const mine = new Set(model!.questions.map((question) => question.mine))
        for (const [key, text] of typed)
          if (key.startsWith(`${who} `)) expect(texts.has(text) || mine.has(text), text).toBe(true)
      })
    }),
    { numRuns: 1_500 },
  )
  expect(took).toBeGreaterThan(50)
  expect(whole).toBeGreaterThan(5)
}, 120_000)

test('held arrow keys send nothing until they rest for 400 ms, and then one move', async () => {
  const server = new TestBoard()
  const card = testCard({ x: 100, y: 100 })
  server.act({ type: 'add', item: card })
  const browser = new Browser(server)
  await browser.answer()
  const { session, timers, waits } = browser
  const done = vi.fn()
  for (let count = 0; count < 5; count++) {
    session.nudge([card.id], { x: 10, y: 0 }, done)
    await settle()
    // Each key begins the wait anew.
    expect([...timers].map((run) => waits.get(run))).toEqual([400])
    expect(browser.open).toHaveLength(0)
  }
  expect(session.getSnapshot().view!.byId.get(card.id)!.x).toBe(150)
  expect(done).not.toHaveBeenCalled()
  await browser.tick()
  expect(done).toHaveBeenCalledTimes(1)
  while (browser.open.length) await browser.answer()
  expect(server.history.map(({ change }) => change)).toMatchObject([
    { type: 'add' },
    { type: 'move', id: card.id, x: 150, y: 100 },
  ])
  // Another act ends the wait too, and comes after the move.
  session.nudge([card.id], { x: 0, y: 10 }, done)
  session.act((model) => acted(model, { type: 'delete', id: card.id }))
  while (browser.open.length) await browser.answer()
  expect(server.history.slice(2).map(({ change }) => change.type)).toEqual(['move', 'delete'])
})

test('held keys make an image larger in one change, and a move in between is its own', async () => {
  const server = new TestBoard()
  const image = testImage({ x: 100, y: 100 })
  server.act({ type: 'add', item: image })
  const browser = new Browser(server)
  await browser.answer()
  const { session } = browser
  for (let count = 0; count < 3; count++) {
    const now = session.getSnapshot().view!.byId.get(image.id)!
    const pull = resized(now, 'e', { x: 20, y: 0 }, { image: now.image })
    session.resize({ id: image.id, ...pull }, now, () => {})
  }
  expect(session.getSnapshot().view!.byId.get(image.id)).toMatchObject({ w: 540, h: 304 })
  session.nudge([image.id], { x: 10, y: 0 }, () => {})
  await browser.tick()
  while (browser.open.length) await browser.answer()
  expect(server.history.slice(1).map(({ change }) => change)).toEqual([
    { type: 'size', id: image.id, w: 540 },
    { type: 'move', id: image.id, x: 110, y: 100 },
  ])
})

test('a refused batch goes one by one: only the wrong change is refused', async () => {
  const server = new TestBoard()
  const browser = new Browser(server)
  const good = testCard()
  const bad = testCard({ text: 'too much' })
  const { send } = browser.api
  browser.api.send = (id, changes) =>
    changes.some(({ change }) => change.type === 'add' && change.item.id === bad.id)
      ? Promise.reject(new ApiError(400, 'bad_request', 'This can’t be saved.'))
      : send(id, changes)
  await browser.answer()
  browser.session.act((model) =>
    acted(acted(model, { type: 'add', item: bad }, { typed: true }), { type: 'add', item: good }),
  )
  await settle()
  while (browser.open.length) await browser.answer()
  expect([...server.copy.items.keys()]).toEqual([good.id])
  const [question] = browser.session.getSnapshot().model!.questions
  expect(question).toMatchObject({
    ...{ kind: 'refused', mine: 'too much', reason: 'This can’t be saved.' },
  })
})

test('a page that was left hears nothing more, but still sends what waited', async () => {
  const server = new TestBoard()
  const browser = new Browser(server)
  await browser.answer()
  const card = testCard()
  const changed = vi.fn()
  const { session } = browser
  session.act((model) => acted(model, { type: 'add', item: card }))
  session.act((model) => typing(begun(model, card), 'typed, not saved'))
  session.subscribe(changed)
  session.stop()
  changed.mockClear()
  expect([browser.listener, browser.control]).toEqual([undefined, undefined])
  while (browser.open.length) await browser.answer()
  expect(server.copy.items.get(card.id)?.text).toBe('typed, not saved')
  expect(changed).not.toHaveBeenCalled()

  // The page that comes next asks again with the same ids, and has nothing left over.
  browser.enter()
  while (browser.open.length) await browser.answer()
  expect(browser.session.getSnapshot().model!.waiting).toEqual([])
  expect(server.history).toHaveLength(2)
  expect(browser.kept.size).toBe(0)
})

test('a number that was skipped is asked for at once, without waiting for a new connection', async () => {
  const server = new TestBoard()
  const browser = new Browser(server)
  await browser.answer()
  server.act({ type: 'add', item: testCard() })
  server.onChange = (change) => browser.inbox.push(change)
  server.act({ type: 'add', item: testCard() })
  await browser.hear(0, false)
  expect(browser.session.getSnapshot().view!.items).toHaveLength(0)
  await browser.answer()
  expect(browser.session.getSnapshot().view!.items).toHaveLength(2)
})
