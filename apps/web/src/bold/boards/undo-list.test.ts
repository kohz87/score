import { expect, test } from 'vitest'
import { newId } from '../../data/ids.ts'
import {
  acted,
  answered,
  begun,
  connectedBy,
  ended,
  marked,
  modelOf,
  received,
  sendable,
  typing,
  type BoardModel,
} from './board-model.ts'
import { agentOf, testCard, TestBoard } from './board-test-server.ts'
import { addedTogether, deletedTogether } from './board-group.ts'
import { viewOf } from './board-view.ts'
import {
  ACTS_KEPT,
  canUndo,
  nextUndo,
  runTakenBack,
  takenBack,
  undoAnswered,
  unsentOf,
} from './undo-list.ts'

const start = () => {
  const server = new TestBoard()
  const [a, b] = [testCard({ text: 'a' }), testCard({ text: 'b', x: 400 })]
  for (const item of [a, b]) server.act({ type: 'add', item })
  return { server, a, b, model: modelOf(server.read()) }
}
/** Sends everything; the answers come, and the events when asked for. */
function sent(model: BoardModel, server: TestBoard, events = true): BoardModel {
  const batch = sendable(model, 50)
  let next = marked(model, batch)
  const { results } = server.send(batch)
  batch.forEach(({ changeId }, at) => (next = answered(next, changeId, results[at]!)))
  return events ? received(next, server.since(next.server.seq).changes).model : next
}
const undo = (model: BoardModel, server: TestBoard) => {
  const asked = takenBack(model, newId())
  const request = nextUndo(asked)!
  const answer = server.undo(request)
  const next = undoAnswered(asked, request, answer)
  return { request, model: received(next, server.since(next.server.seq).changes).model }
}

test('what never left is taken back here, and nothing is asked', () => {
  const { a, model } = start()
  const moved = acted(model, { type: 'move', id: a.id, x: 5, y: 5 })
  const back = takenBack(moved, 'undo-1')
  expect(back.waiting).toEqual([])
  expect(nextUndo(back)).toBeNull()
  expect(viewOf(back)).toEqual(viewOf(model))
  expect(canUndo(back)).toBe(false)
  expect(takenBack(back, 'undo-2')).toBe(back)
})

test('what is on its way isn’t drawn any more, and is asked for once it has its number', () => {
  const { server, a, model } = start()
  let now = acted(model, { type: 'delete', id: a.id })
  now = marked(now, sendable(now, 50))
  now = takenBack(now, 'undo-1')
  expect(viewOf(now).byId.has(a.id)).toBe(true)
  expect(nextUndo(now)).toBeNull()
  expect(unsentOf(now)).toBe(1)
  now = sent(now, server)
  expect(nextUndo(now)).toEqual({ changeId: 'undo-1', seq: 3 })
})

test('a connection that somebody else had made already is never taken back', () => {
  for (const events of [true, false]) {
    const { server, a, b, model } = start()
    server.act({ type: 'connect', id: testCard().id, from: a.id, to: b.id }, agentOf('designer'))
    let now = sent(connectedBy(model, a.id, b.id), server, events)
    now = received(now, server.since(now.server.seq).changes).model
    expect(now.waiting).toEqual([])
    expect(canUndo(now), `events ${events}`).toBe(false)
  }
  const { server, a, b, model } = start()
  const own = sent(connectedBy(model, a.id, b.id), server)
  expect(undo(own, server).request).toMatchObject({ seq: 3 })
  expect(server.copy.links.size).toBe(0)
})

test('the last 30 acts, newest first; a refused one leaves the list with the server’s sentence', () => {
  const { server, a, b, model } = start()
  let now = model
  for (let x = 0; x < 35; x++) now = sent(acted(now, { type: 'move', id: a.id, x, y: 0 }), server)
  expect(now.acts).toHaveLength(ACTS_KEPT)
  now = sent(acted(now, { type: 'move', id: b.id, x: 1, y: 1 }), server)
  server.act({ type: 'move', id: b.id, x: 2, y: 2 })
  const refused = undo(now, server)
  expect(refused.model.notice).toBe('builder has changed this card since.')
  expect(refused.model.acts).toHaveLength(ACTS_KEPT - 1)
  now = refused.model
  while (canUndo(now)) now = undo(now, server).model
  expect(server.copy.items.get(a.id)!.x).toBe(5)
  expect(server.copy.items.get(b.id)!.x).toBe(2)
})

test('what was done in one act is one step: taken back whole, and one of the 30 (U2-8e)', () => {
  const { server, a, b, model } = start()
  const [c, d] = [testCard({ text: 'c' }), testCard({ text: 'd' })]
  const pasted = (now: BoardModel) =>
    addedTogether(now, { cards: [c, d], links: [{ from: c.id, to: d.id }] })
  // What never left is taken back here.
  expect(takenBack(pasted(model), 'undo-1')).toMatchObject({ waiting: [], acts: [] })

  let now = sent(pasted(model), server)
  const both = undo(now, server)
  expect(both.request).toEqual({ changeId: expect.any(String) as string, seqs: [3, 4, 5] })
  expect([...server.copy.items.keys()]).toEqual([a.id, b.id])
  expect(server.copy.links.size).toBe(0)

  now = sent(connectedBy(both.model, a.id, b.id), server)
  const before = viewOf(now)
  now = sent(deletedTogether(now, new Set([a.id, b.id])), server)
  expect(server.copy.items.size).toBe(0)
  now = undo(now, server).model
  const looks = ({ items, links }: typeof before) => [
    items.map(({ item, rank }) => [item.id, item.text, rank]),
    links.map(({ id }) => id),
  ]
  expect(looks(viewOf(now))).toEqual(looks(before))

  // Half of it on its way: the rest never leaves.
  const half = pasted(now)
  const gone = takenBack(marked(half, sendable(half, 1)), 'undo-2')
  expect(gone.waiting).toHaveLength(1)
  expect(viewOf(gone).items).toHaveLength(2)

  let many = model
  for (let count = 0; count < ACTS_KEPT + 5; count++)
    many = addedTogether(many, { cards: [testCard(), testCard()], links: [] })
  expect(many.acts).toHaveLength(2 * ACTS_KEPT)
})

test('of a step somebody has worked on, the rest is taken back and the reason is said (U2-8e)', () => {
  const { server, model } = start()
  const cards = [testCard(), testCard(), testCard()]
  const now = sent(addedTogether(model, { cards, links: [] }), server)
  server.act({ type: 'move', id: cards[1]!.id, x: 9, y: 9 })
  const after = undo(now, server).model
  expect(after.notice).toBe(
    'Taken back: 2 changes. Not taken back: 1 change. builder has changed this card since.',
  )
  expect(server.copy.items.size).toBe(3)
  expect(canUndo(after)).toBe(false)
})

test('a text that is taken back asks nothing when somebody else was faster', () => {
  const { server, a, model } = start()
  let now = ended(typing(begun(model, a), 'mine'))
  now = takenBack(marked(now, sendable(now, 50)), 'undo-1')
  server.act({ type: 'text', id: a.id, text: 'theirs', baseRev: 1 })
  now = sent(now, server)
  expect(now.questions).toEqual([])
  expect(now.notice).toBeNull()
  expect(now.acts).toEqual([])
  expect(viewOf(now).byId.get(a.id)!.text).toBe('theirs')
})

test('what an agent drew in a run is taken back by its run, and what stayed is said', () => {
  const { server, model } = start()
  const [c, d] = [testCard(), testCard()]
  for (const item of [c, d]) server.act({ type: 'add', item }, agentOf('designer'), 'run-1')
  server.act({ type: 'add', item: testCard() }, agentOf('builder'))
  let now = received(model, server.since(2).changes).model
  expect(now.runs).toMatchObject([{ runId: 'run-1', by: { name: 'designer' }, seq: 4 }])
  now = sent(acted(now, { type: 'move', id: c.id, x: 9, y: 9 }), server)
  now = runTakenBack(now, 'run-1', 'undo-1')
  const request = nextUndo(now)!
  expect(request).toEqual({ changeId: 'undo-1', runId: 'run-1' })
  now = undoAnswered(now, request, server.undo(request))
  expect(now.runs).toEqual([])
  expect(now.notice).toBe(
    'Taken back: 1 change. Not taken back: 1 change. You have changed this card since.',
  )
  expect(server.copy.items.has(c.id)).toBe(true)
  expect(server.copy.items.has(d.id)).toBe(false)
  expect(canUndo(now)).toBe(true)
})

test('the late answer to an older text leaves the newer one that a card already asks about (U2-5b)', () => {
  for (const back of [true, false]) {
    const { server, a, model } = start()
    let now = ended(typing(begun(model, a), 'older'))
    const batch = sendable(now, 50)
    now = marked(now, batch)
    // Somebody deletes the card while the person types on, and takes that back.
    server.act({ type: 'delete', id: a.id })
    now = received(now, server.since(2).changes).model
    now = ended(typing(begun(now, { ...a, text: 'older' }), 'newer'))
    expect(now.questions).toMatchObject([{ kind: 'gone', mine: 'newer' }])
    if (back) server.undo({ changeId: 'undo-1', seq: 3 }, agentOf('builder'))
    now = answered(now, batch[0]!.changeId, server.send(batch).results[0]!)
    now = received(now, server.since(3).changes).model
    expect(now.questions).toMatchObject([{ kind: back ? 'conflict' : 'gone', mine: 'newer' }])
  }
})
