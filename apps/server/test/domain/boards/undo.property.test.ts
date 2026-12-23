import { randomUUID } from 'node:crypto'
import type { Board, StoredBoardChange } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { act, BUILDER, desk, onServer, WRITERS, YOU, type Desk } from './helpers.ts'
import { changeOf, markOf, wishes, type Ids } from './random.ts'

// U2-2c: undo never takes back what somebody else did later. Every text, place and layer on the board says who set it.

const acts = fc.array(
  fc.record({ who: fc.nat({ max: 2 }), wish: wishes, undo: fc.boolean(), at: fc.nat({ max: 99 }) }),
  { minLength: 5, maxLength: 60 },
)

/** What stands on the board of the others' work, seen from one writer. */
function ofOthers(board: Pick<Board, 'items' | 'links'>, all: StoredBoardChange[], me: number) {
  const other = (id: string) => id !== WRITERS[me]!.id
  return {
    texts: board.items.filter(({ text }) => markOf(text) !== me).map(({ id, text }) => [id, text]),
    places: board.items.filter(({ x }) => x % 10 !== me).map(({ id, x, y }) => [id, x, y]),
    sizes: board.items
      .filter(({ image, w }) => image && w % 10 !== me)
      .map(({ id, w, h }) => [id, w, h]),
    // A layer is the number of the change that chose it.
    layers: board.items
      .filter(({ layer }) => other(all[Math.abs(layer) - 1]!.by.id))
      .map(({ id, layer }) => [id, layer]),
    cards: board.items.filter(({ by }) => other(by.id)).map(({ id, by }) => [id, by]),
    links: board.links.filter(({ by }) => other(by.id)),
  }
}
type Others = ReturnType<typeof ofOthers>
function stillThere(before: Others, after: Others) {
  for (const kind of Object.keys(before) as (keyof Others)[])
    for (const thing of before[kind]) expect(after[kind], kind).toContainEqual(thing)
}
const history = ({ boards }: Desk, board: string) => boards.since(board, 0).changes
/** As a person sees it: the revision of a text that came back is a new one. */
const looks = (server: Desk, board: string) => {
  const { items, links } = onServer(server, board)
  return { items: items.map((item) => ({ ...item, textRev: 0 })), links }
}

test('an undo leaves everything that the others set, also when one takes back all of one’s own', async () => {
  const server = desk()
  const { boards } = server
  let took = 0
  await fc.assert(
    fc.asyncProperty(acts, fc.nat({ max: 2 }), async (list, last) => {
      const board = await server.board()
      const ids: Ids = { cards: [], links: [] }
      const undo = async (me: number, seqs: number[]) => {
        const before = ofOthers(boards.read(board), history(server, board), me)
        const answer = await boards.undo(board, randomUUID(), seqs, WRITERS[me]!)
        stillThere(before, ofOthers(boards.read(board), history(server, board), me))
        expect(answer.undone.length + answer.stayed.length).toBe(seqs.length)
        took += answer.undone.length
      }
      const own = (me: number) =>
        history(server, board).filter(({ by, undoes }) => by.id === WRITERS[me]!.id && !undoes)
      for (const { who, wish, undo: back, at } of list) {
        if (back && at % 2) {
          const mine = own(who)
          if (mine.length) await undo(who, [mine[at % mine.length]!.seq])
          continue
        }
        const change = changeOf(wish, boards.read(board), ids, who)
        if (change) await act(server, board, WRITERS[who]!, change)
      }
      // One after the other, or in one request as after a paste.
      const mine = own(last).map(({ seq }) => seq)
      if (list.length % 2) for (const seq of mine.reverse()) await undo(last, [seq])
      else if (mine.length) await undo(last, mine)
    }),
    { numRuns: 90 },
  )
  // Not a test of refusals only.
  expect(took).toBeGreaterThan(100)
}, 120_000)

test('alone, one’s own undos go back step by step to every board there was', async () => {
  const server = desk()
  const { boards } = server
  await fc.assert(
    fc.asyncProperty(fc.array(wishes, { minLength: 5, maxLength: 50 }), async (list) => {
      const board = await server.board()
      const ids: Ids = { cards: [], links: [] }
      const steps: { seq: number; before: unknown }[] = []
      for (const wish of list) {
        const change = changeOf(wish, boards.read(board), ids, 0)
        if (!change) continue
        const before = looks(server, board)
        const { seq: last } = boards.read(board)
        const result = await act(server, board, YOU, change)
        if (result.status === 'applied' && result.seq > last)
          steps.push({ seq: result.seq, before })
      }
      for (const { seq, before } of steps.reverse()) {
        const answer = await boards.undo(board, randomUUID(), seq, YOU)
        expect(answer).toMatchObject({ undone: [seq], stayed: [] })
        expect(looks(server, board)).toEqual(before)
      }
      expect(boards.read(board)).toMatchObject({ items: [], links: [] })
    }),
    { numRuns: 60 },
  )
}, 120_000)

test('a run of an agent is taken back whole when nobody came after it, and never costs the others anything', async () => {
  const server = desk()
  const { boards } = server
  const list = fc.array(wishes, { minLength: 1, maxLength: 25 })
  await fc.assert(
    fc.asyncProperty(
      list,
      list,
      fc.array(acts, { maxLength: 1 }),
      async (first, run, meanwhile) => {
        const board = await server.board()
        const ids: Ids = { cards: [], links: [] }
        const draw = async (wish: (typeof run)[number], who: number, runId: string | null) => {
          const change = changeOf(wish, boards.read(board), ids, who)
          if (change) await act(server, board, WRITERS[who]!, change, runId)
        }
        for (const wish of first) await draw(wish, 0, null)
        const start = looks(server, board)
        const others = (meanwhile[0] ?? []).filter(({ who }) => who !== 1)
        const runId = randomUUID()
        for (const [at, wish] of run.entries()) {
          await draw(wish, 1, runId)
          if (others[at]) await draw(others[at].wish, others[at].who, null)
        }
        const all = history(server, board)
        const drawn = all.filter((change) => change.runId === runId).map(({ seq }) => seq)
        const before = ofOthers(boards.read(board), all, 1)
        const { undone, stayed } = await boards.undoRun(board, randomUUID(), runId)
        expect([...undone, ...stayed.map(({ seq }) => seq)].sort((a, b) => b - a)).toEqual(
          drawn.reverse(),
        )
        stillThere(before, ofOthers(boards.read(board), history(server, board), 1))
        if (others.length) return
        expect(stayed).toEqual([])
        expect(looks(server, board)).toEqual(start)
      },
    ),
    { numRuns: 60 },
  )
  expect(WRITERS[1]).toBe(BUILDER)
}, 120_000)
