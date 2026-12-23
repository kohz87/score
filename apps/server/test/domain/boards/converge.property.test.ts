import type {
  BoardChangeRequest,
  BoardChangeResult,
  BoardNewItem,
  StoredBoardChange,
} from '@score/contract'
import { BoardChangeResultSchema, compareBoardLayers } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { applyChange, emptyBoard, type BoardState } from '../../../src/domain/boards/apply.ts'
import { asked, Copy, desk, onServer, rebuilt, WRITERS, YOU, type Desk } from './helpers.ts'
import { changeOf, frames, wishes, type Ids } from './random.ts'

// U2-2a, U2-2b, U2-2d, U2-2e: three writers on one board, whose answers get lost and whose connections are cut.

const nat = fc.nat({ max: 999 })
const steps = fc.array(
  fc.record({
    who: fc.nat({ max: 2 }),
    wish: wishes,
    at: nat,
    does: fc.oneof(
      { weight: 6, arbitrary: fc.constantFrom('act' as const, 'act, answer lost' as const) },
      { weight: 5, arbitrary: fc.constantFrom('hear' as const, 'hear twice' as const) },
      { weight: 2, arbitrary: fc.constantFrom('send again' as const, 'undo' as const) },
      { weight: 1, arbitrary: fc.constantFrom('cut' as const, 'connect again' as const) },
    ),
  }),
  { minLength: 10, maxLength: 90 },
)

interface Sent {
  request: BoardChangeRequest
  result: BoardChangeResult
}
class Writer {
  copy = new Copy()
  online = true
  /** Told, and not yet read. */
  inbox: StoredBoardChange[] = []
  /** Drawn without a connection, to be sent when it is back. */
  waiting: BoardChangeRequest[] = []
  sent: Sent[] = []
  constructor(readonly index: number) {}
  get by() {
    return WRITERS[this.index]!
  }
}

async function run(server: Desk, list: typeof steps extends fc.Arbitrary<infer T> ? T : never) {
  const { boards, ingest, told } = server
  const board = await server.board()
  told.length = 0
  const writers = [new Writer(0), new Writer(1), new Writer(2)]
  const ids: Ids = { cards: [], links: [] }
  let heard = 0

  const pass = async () => {
    await ingest.flushListeners()
    for (const change of told.slice(heard))
      for (const writer of writers) if (writer.online) writer.inbox.push(change)
    heard = told.length
  }
  const send = async (writer: Writer, requests: BoardChangeRequest[]) => {
    if (requests.length === 0) return
    const { results } = await boards.change(board, requests, writer.by, null)
    expect(results).toHaveLength(requests.length)
    requests.forEach((request, at) =>
      writer.sent.push({ request, result: BoardChangeResultSchema.parse(results[at]) }),
    )
    await pass()
  }
  const catchUp = (writer: Writer) => {
    const missed = boards.since(board, writer.copy.seq)
    expect(missed.reset).toBe(false)
    for (const change of missed.changes) expect(writer.copy.take(change)).toBe(true)
    expect(writer.copy.seq).toBe(missed.seq)
  }
  const back = async (writer: Writer) => {
    writer.online = true
    catchUp(writer)
    await send(writer, writer.waiting.splice(0))
  }

  for (const { who, wish, at, does } of list) {
    const writer = writers[who]!
    if (does.startsWith('act')) {
      const seen = {
        items: [...writer.copy.items.values()],
        links: [...writer.copy.links.values()],
      }
      const change = changeOf(wish, seen, ids, who)
      if (!change) continue
      const request = asked(change)
      if (writer.online) await send(writer, [request])
      else writer.waiting.push(request)
      // An answer that got lost is asked for at once, or much later by "send again".
      if (does !== 'act' && at % 2 && writer.online) {
        const again = await boards.change(board, [request], writer.by, null)
        expect(again.results).toEqual([writer.sent.at(-1)!.result])
      }
    } else if (does.startsWith('hear')) {
      // In any order: the one that is read may be ahead of others.
      const change = writer.inbox[at % (writer.inbox.length || 1)]
      if (!change) continue
      if (does === 'hear') writer.inbox.splice(writer.inbox.indexOf(change), 1)
      if (!writer.copy.take(change)) catchUp(writer)
    } else if (does === 'send again') {
      const old = writer.sent[at % (writer.sent.length || 1)]
      if (!old) continue
      const { seq } = boards.read(board)
      const again = await boards.change(board, [old.request], writer.by, null)
      expect(again).toEqual({ seq, results: [old.result] })
    } else if (does === 'undo') {
      const mine = writer.sent.filter(({ result }) => result.status === 'applied')
      const { result } = mine[at % (mine.length || 1)] ?? {}
      if (result?.status !== 'applied') continue
      const undo = await boards.undo(board, asked(wishless).changeId, result.seq, writer.by)
      expect(undo.undone.length + undo.stayed.length).toBe(1)
      await pass()
    } else if (does === 'cut') {
      writer.online = false
      writer.inbox = []
    } else await back(writer)
  }
  for (const writer of writers) await back(writer)
  for (const writer of writers) catchUp(writer)
  return { board, writers }
}
const wishless = { type: 'delete', id: '00000000-0000-4000-8000-000000000001' } as const

test('whatever is lost, doubled or late: all copies are the board, and the board is its changes', async () => {
  const server = desk()
  await fc.assert(
    fc.asyncProperty(steps, async (list) => {
      const { board, writers } = await run(server, list)
      const now = onServer(server, board)
      const { board: anew, all } = rebuilt(server, board)
      expect(anew).toEqual(now)
      for (const writer of writers) expect(writer.copy.shown()).toEqual(now)
      // The stream told each change once and in turn, as it is stored.
      expect(server.told).toEqual(all)
      expect(all.map(({ seq }) => seq)).toEqual(all.map((_, at) => at + 1))

      // Each request that was applied is in the history with its author; any other has a result that says so.
      const stored = new Map(all.map((change) => [change.changeId, change]))
      let applied = 0
      for (const writer of writers)
        for (const { request, result } of writer.sent) {
          const found = stored.get(request.changeId)
          if (result.status !== 'applied') {
            expect(found).toBeUndefined()
            continue
          }
          if (found) {
            applied += 1
            expect(found).toMatchObject({ seq: result.seq, change: request.change, by: writer.by })
            continue
          }
          // The same connection a second time: the number is that of the one that stood there.
          const { from, to } = request.change as { from: string; to: string }
          expect(all[result.seq - 1]!.change).toMatchObject({ type: 'connect', from, to })
        }
      expect(all.filter(({ undoes }) => undoes === null)).toHaveLength(applied)

      // No two cards share a layer, so every copy draws them in the same order.
      expect(new Set(now.items.map(({ layer }) => layer)).size).toBe(now.items.length)
    }),
    { numRuns: 60 },
  )
}, 120_000)

test('the store, which loads only a part of the board, gives what the whole board gives', async () => {
  const server = desk()
  const list = fc.array(fc.record({ who: fc.nat({ max: 2 }), wish: wishes }), { maxLength: 60 })
  await fc.assert(
    fc.asyncProperty(list, async (wanted) => {
      const board = await server.board()
      const ids: Ids = { cards: [], links: [] }
      let whole: BoardState = emptyBoard()
      for (const { who, wish } of wanted) {
        const change = changeOf(wish, server.boards.read(board), ids, who)
        if (!change) continue
        const by = WRITERS[who]!
        const { results } = await server.boards.change(board, [asked(change)], by, null)
        const { board: next, result } = applyChange(whole, change, by)
        expect(results[0]).toMatchObject(result)
        whole = next
      }
      const now = onServer(server, board)
      const cards = [...whole.cards.values()].filter(({ deletedSeq }) => deletedSeq === null)
      const lines = [...whole.lines.values()].filter(({ deletedSeq }) => deletedSeq === null)
      expect(whole.count).toEqual({ cards: now.items.length, lines: now.links.length })
      expect(cards).toHaveLength(now.items.length)
      expect(lines).toHaveLength(now.links.length)
      for (const { id, textRev, ...item } of now.items)
        expect(whole.cards.get(id)).toMatchObject({
          ...item,
          ...{ textSeq: textRev, by: { kind: item.by.kind, id: item.by.id } },
        })
    }),
    { numRuns: 60 },
  )
}, 120_000)

const holds = (a: BoardNewItem, b: BoardNewItem) =>
  b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h

test('a new card lies on top, a new frame behind or just above the frame it is in; front and back put a card before or behind all others', async () => {
  const server = desk()
  let nested = 0
  const size = { minLength: 15, maxLength: 40 }
  await fc.assert(
    fc.asyncProperty(fc.array(fc.oneof(wishes, frames), size), async (wanted) => {
      const board = await server.board()
      const ids: Ids = { cards: [], links: [] }
      for (const wish of wanted) {
        const change = changeOf(wish, server.boards.read(board), ids, 0)
        if (!change) continue
        const { results } = await server.boards.change(board, [asked(change)], YOU, null)
        if (results[0]!.status !== 'applied') continue
        const order = server.boards.read(board).items.sort(compareBoardLayers)
        if (change.type === 'add')
          if (change.item.kind === 'frame') {
            const at = order.findIndex(({ id }) => id === change.item.id)
            const around = order.filter(
              (one) => one.kind === 'frame' && one.id !== change.item.id && holds(one, change.item),
            )
            expect(order[at - 1]?.id).toBe(around.at(-1)?.id)
            if (around.length) nested += 1
          } else expect(order.at(-1)!.id).toBe(change.item.id)
        if (change.type === 'layer')
          expect((change.to === 'front' ? order.at(-1) : order[0])!.id).toBe(change.id)
      }
    }),
    { numRuns: 40 },
  )
  expect(nested).toBeGreaterThan(20)
}, 60_000)
