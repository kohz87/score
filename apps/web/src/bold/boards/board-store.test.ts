import { expect, test } from 'vitest'
import { begun, modelOf, typing } from './board-model.ts'
import { keep, readKept, type BoardStorage } from './board-store.ts'
import { testCard, TestBoard } from './board-test-server.ts'

function store() {
  const kept = new Map<string, string>()
  const storage: BoardStorage = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
  }
  return { kept, storage }
}

/** Somebody types in a card that is on the board already, so it has an author, a layer and a revision. */
function typingIn(text: string) {
  const board = new TestBoard()
  board.act({ type: 'add', item: testCard() })
  const model = modelOf(board.read())
  return typing(begun(model, [...model.server.items.values()][0]!), text)
}

test('a text that is being typed is there again after the page was loaded anew', () => {
  const { storage } = store()
  const model = typingIn('Half a sent')
  keep(storage, 'board-1', model)
  expect(readKept(storage, 'board-1')?.draft).toEqual(model.draft)
  expect(readKept(storage, 'board-2')).toBeUndefined()
})

test('nothing is kept once everything is on the server', () => {
  const { kept, storage } = store()
  keep(storage, 'board-1', typingIn('Half a sent'))
  keep(storage, 'board-1', { waiting: [], questions: [], draft: null })
  expect(kept.size).toBe(0)
})

test('a part that can’t be read is left out, and the others stay', () => {
  const { kept, storage } = store()
  const model = typingIn('Half a sent')
  keep(storage, 'board-1', model)
  const [key, text] = [...kept][0]!
  kept.set(key, JSON.stringify({ ...JSON.parse(text), waiting: [{ change: 'odd' }], questions: 3 }))
  expect(readKept(storage, 'board-1')).toEqual({ waiting: [], questions: [], draft: model.draft })
  kept.set(key, '{')
  expect(readKept(storage, 'board-1')).toBeUndefined()
})
