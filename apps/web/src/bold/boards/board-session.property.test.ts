import type { StoredBoardChange, StreamEvent } from '@score/contract'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { acted, begun, connectedBy, ended, typing } from './board-model.ts'
import { createBoardSession, type BoardApi, type BoardSession } from './board-session.ts'
import type { BoardStorage } from './board-store.ts'
import { agentOf, testCard, TestBoard } from './board-test-server.ts'

// Two browsers on one scripted server: requests that wait, fail or lose their answer, events late or twice, pages that are
// left and opened again. In the end both have the server's board.

/** Lets every answer that is there be read. */
const settle = async () => {
  for (let at = 0; at < 30; at++) await Promise.resolve()
}

class Browser {
  session!: BoardSession
  online = true
  open: (() => void)[] = []
  timers = new Set<() => void>()
  inbox: StoredBoardChange[] = []
  listener: ((event: StreamEvent) => void) | undefined
  control: (() => void) | undefined
  kept = new Map<string, string>()
  calls = 0
  storage: BoardStorage = {
    getItem: (key) => this.kept.get(key) ?? null,
    setItem: (key, value) => void this.kept.set(key, value),
    removeItem: (key) => void this.kept.delete(key),
  }

  constructor(
    readonly server: TestBoard,
    readonly by = agentOf('one'),
  ) {
    this.enter()
  }
  /** The answer waits until the test lets it through; `lost` after the server has done its part. */
  private ask<T>(run: () => T): Promise<T> {
    this.calls++
    return new Promise((resolve, reject) => {
      this.open.push(() => {
        if (!this.online) return reject(new TypeError('Failed to fetch'))
        try {
          const answer = structuredClone(run())
          if (this.lose) reject(new ApiError(0, 'network_error', 'lost'))
          else resolve(answer)
        } catch (error) {
          reject(error as Error)
        }
      })
    })
  }
  lose = false
  api: BoardApi = {
    load: () => this.ask(() => this.server.read()),
    since: (_, seq) => this.ask(() => this.server.since(seq)),
    send: (_, changes) => this.ask(() => this.server.send(changes, this.by)),
  }
  enter() {
    this.session = createBoardSession(this.server.id, {
      ...{ api: this.api, storage: this.storage },
      stream: {
        subscribe: (listener) => {
          this.listener = listener
          return () => {
            if (this.listener === listener) this.listener = undefined
          }
        },
        onControl: (listener) => {
          this.control = listener
          return () => {
            if (this.control === listener) this.control = undefined
          }
        },
      },
      later: (run) => {
        this.timers.add(run)
        return () => this.timers.delete(run)
      },
    })
    this.session.start()
  }
  async answer(at = 0) {
    this.open.splice(at % (this.open.length || 1), 1)[0]?.()
    await settle()
  }
  async hear(at: number, twice: boolean) {
    if (!this.inbox.length) return
    const index = at % this.inbox.length
    const change = this.inbox[index]!
    if (!twice) this.inbox.splice(index, 1)
    this.listener?.({
      ...{ seq: change.seq, ts: change.at, type: 'board.changed' },
      data: { boardId: this.server.id, changes: [change] },
    } as StreamEvent)
    await settle()
  }
  async tick() {
    const timers = [...this.timers]
    this.timers.clear()
    timers.forEach((run) => run())
    await settle()
  }
}

const nat = fc.nat({ max: 999 })
const steps = fc.array(
  fc.record({
    who: fc.nat({ max: 1 }),
    does: fc.oneof(
      {
        weight: 5,
        arbitrary: fc.constantFrom(...(['add', 'text', 'move', 'connect', 'delete'] as const)),
      },
      { weight: 6, arbitrary: fc.constantFrom(...(['answer', 'hear', 'hear twice'] as const)) },
      { weight: 1, arbitrary: fc.constantFrom(...(['lose', 'cut', 'back'] as const)) },
      { weight: 1, arbitrary: fc.constantFrom(...(['tick', 'leave'] as const)) },
    ),
    a: nat,
    b: nat,
  }),
  { minLength: 10, maxLength: 70 },
)

test('two browsers end up with the same board, whatever is lost, late, doubled or left', async () => {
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
        else if (!card || !other) continue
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
        const mine = new Set(model!.questions.map((question) => question.mine))
        for (const [key, text] of typed)
          if (key.startsWith(`${who} `)) expect(texts.has(text) || mine.has(text), text).toBe(true)
      })
    }),
    { numRuns: 120 },
  )
}, 120_000)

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
