import {
  boardImageSize,
  compareBoardLayers,
  type BoardChangeRequest,
  type BoardItem,
  type StoredBoardChange,
} from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { BoardCopy } from './board-copy.ts'
import { deletedTogether, dropped } from './board-group.ts'
import { shifted } from './board-geometry.ts'
import {
  acted,
  answered,
  begun,
  connectedBy,
  ended,
  givenUp,
  loaded,
  marked,
  modelOf,
  received,
  sendable,
  typing,
  type BoardModel,
} from './board-model.ts'
import { agentOf, testCard, TestBoard, testId, testImage } from './board-test-server.ts'
import { viewOf } from './board-view.ts'

// U2-4a and U2-4b: answers and events that come in any order, twice, late or never.

const nat = fc.nat({ max: 999 })
const step = fc.record({
  does: fc.oneof(
    {
      weight: 6,
      arbitrary: fc.constantFrom('add' as const, 'type' as const, 'save' as const, 'drag' as const),
    },
    {
      weight: 3,
      arbitrary: fc.constantFrom(
        ...(['drop', 'layer', 'connect', 'delete', 'keep typing', 'pull'] as const),
      ),
    },
    {
      weight: 6,
      arbitrary: fc.constantFrom(...(['send', 'answer', 'event', 'event twice'] as const)),
    },
    { weight: 2, arbitrary: fc.constantFrom(...(['ask', 'load', 'lose the answer'] as const)) },
    {
      weight: 4,
      arbitrary: fc.constantFrom(
        ...(['other text', 'other move', 'other delete', 'other size'] as const),
      ),
    },
  ),
  a: nat,
  b: nat,
})

export const plain = ({ seq, items, links }: BoardCopy) => ({
  seq,
  items: [...items.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
  links: [...links.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
})

/** Everywhere a typed text can be while the person still has it before them. */
const texts = (model: BoardModel) => [
  ...model.waiting.flatMap(({ change }) =>
    change.type === 'text' ? [change.text] : change.type === 'add' ? [change.item.text] : [],
  ),
  ...model.questions.map(({ mine }) => mine),
  ...(model.draft ? [model.draft.text] : []),
]

test('any order of answers and events ends at the server’s board, and no typed text is lost', () => {
  let nested = 0
  const outcomes = new Set<string>()
  fc.assert(
    fc.property(fc.array(step, { minLength: 10, maxLength: 80 }), (steps) => {
      const server = new TestBoard()
      server.most = 8
      server.act({ type: 'add', item: testCard() })
      server.act({ type: 'add', item: testCard({ x: 300 }) })
      let model = modelOf(server.read())
      let inbox: StoredBoardChange[] = []
      server.onChange = (change) => inbox.push(change)
      let batch: BoardChangeRequest[] | null = null
      let reply: ReturnType<TestBoard['send']> | null = null
      /** The last text saved for each card, and whether its card was deleted by the person. */
      const typed = new Map<string, string>()
      let count = 0
      /** Where the dragged cards were. */
      let held: ReadonlyMap<string, BoardItem> = new Map()

      const hear = (changes: StoredBoardChange[]) => {
        const heard = received(model, changes)
        model = heard.model
        if (heard.gap) model = received(model, server.since(model.server.seq).changes).model
      }
      const answer = () => {
        if (!batch || !reply) return
        batch.forEach(({ changeId }, at) => {
          outcomes.add(reply!.results[at]!.status)
          model = answered(model, changeId, reply!.results[at]!)
        })
        batch = reply = null
      }
      const send = () => {
        if (batch) return
        const next = sendable(model, 50)
        if (!next.length) return
        batch = next
        model = marked(model, next)
        reply = server.send(next)
      }
      const save = () => {
        const { draft } = model
        model = ended(model)
        if (draft && draft.text !== draft.before) typed.set(draft.id, draft.text)
      }

      for (const { does, a, b } of steps) {
        const seen = viewOf(model)
        const pick = (at: number) => seen.items[at % (seen.items.length || 1)]?.item
        const card = pick(a)
        const theirs = [...server.copy.items.values()][a % (server.copy.items.size || 1)]
        const by = agentOf('builder')
        if (does === 'add') {
          // Some are frames, large and small, so that they lie in one another.
          const side = 200 + ((a + b) % 4) * 900
          const size = b % 2 === 0 && { kind: 'frame' as const, w: side, h: side }
          const item = a % 3 ? testCard({ x: a, y: b, ...size }) : testImage({ x: a, y: b })
          model = acted(model, { type: 'add', item })
        } else if (does === 'type' && card) model = typing(begun(model, card), `mine ${++count}`)
        else if (does === 'keep typing' && model.draft) model = typing(model, `mine ${++count}`)
        else if (does === 'save') save()
        else if (does === 'drag' && card) {
          // One card, or several at once; those that lie at an edge hold the others back.
          held = new Map(
            [card, pick(b)!, pick(a + b)!].slice(0, 1 + (b % 3)).map((one) => [one.id, one]),
          )
          model = { ...model, drag: { places: shifted(held, { x: a - 300, y: b - 300 }) } }
        } else if (does === 'drop' && model.drag) {
          model = dropped(model, held)
        } else if (does === 'layer' && card)
          model = acted(model, { type: 'layer', id: card.id, to: b % 2 ? 'front' : 'back' })
        else if (does === 'pull' && card)
          model = dropped(
            { ...model, drag: { id: card.id, w: 40 + b } },
            new Map([[card.id, card]]),
          )
        else if (does === 'connect' && card) model = connectedBy(model, card.id, pick(b)!.id)
        else if (does === 'delete' && card && b % 3 === 0) {
          model = deletedTogether(model, new Set([card.id]))
          typed.delete(card.id)
        } else if (does === 'send') send()
        else if (does === 'answer') answer()
        // The request arrived, but nobody knows: the same one is sent again.
        else if (does === 'lose the answer') batch = reply = null
        else if (does.startsWith('event') && inbox.length) {
          const at = a % inbox.length
          const [event] = does === 'event' ? inbox.splice(at, 1) : [inbox[at]!]
          hear([event!])
        } else if (does === 'ask') hear(server.since(model.server.seq).changes)
        else if (does === 'load') model = loaded(model, server.read())
        else if (does === 'other text' && theirs)
          server.act(
            { type: 'text', id: theirs.id, text: `theirs ${++count}`, baseRev: theirs.textRev },
            by,
          )
        else if (does === 'other move' && theirs)
          server.act({ type: 'move', id: theirs.id, x: b, y: a }, by)
        else if (does === 'other delete' && theirs && b % 3 === 0)
          server.act({ type: 'delete', id: theirs.id }, by)
        else if (does === 'other size' && theirs)
          server.act({ type: 'size', id: theirs.id, w: 40 + a }, by)

        // U2-4b
        if (model.drag && 'places' in model.drag) {
          const { byId } = viewOf(model)
          for (const [id, at] of model.drag.places)
            if (byId.has(id)) expect(byId.get(id)).toMatchObject(at)
        }
        // U2-4a: on the server, or before the person.
        const stored = server.history.flatMap(({ change }) =>
          change.type === 'text' ? [change.text] : change.type === 'add' ? [change.item.text] : [],
        )
        const here = new Set([...stored, ...texts(model)])
        for (const text of typed.values()) expect(here).toContain(text)
      }

      // Everything arrives in the end.
      save()
      model = { ...model, drag: null }
      for (let round = 0; round < 6; round++) {
        answer()
        send()
        answer()
        hear(inbox)
        inbox = []
      }
      hear(server.since(model.server.seq).changes)
      expect(model.waiting).toEqual([])
      expect(plain(model.server)).toEqual(plain(server.copy))
      for (const { image, w, h } of server.copy.items.values())
        if (image) expect(boardImageSize(image, w)).toEqual({ w, h })
      const view = viewOf(model)
      expect(view.items.map(({ item }) => item)).toEqual(plain(server.copy).items)
      const byLayer = [...view.items].sort((a, b) => a.rank - b.rank).map(({ item }) => item)
      expect(byLayer).toEqual([...byLayer].sort(compareBoardLayers))
      nested += byLayer.filter(({ within }) => within?.length).length
    }),
    { numRuns: 300 },
  )
  // The random acts reach what they are meant to reach.
  expect([...outcomes].sort()).toEqual(['applied', 'conflict', 'gone', 'refused'])
  expect(nested).toBeGreaterThan(0)
}, 120_000)

test('giving up leaves nothing behind', () => {
  const server = new TestBoard()
  const card = testCard({ id: testId() })
  server.act({ type: 'add', item: card })
  const model = modelOf(server.read())
  expect(givenUp(typing(begun(model, card), 'other'))).toEqual(model)
})
