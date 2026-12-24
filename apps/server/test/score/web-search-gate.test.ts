import { expect, test } from 'vitest'
import { engineSuite } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { anthropicAnswer, ASKED, json, searchWorld } from './web-search-helpers.ts'

// RT.R3-13: what a person is asked before a web search, and how far their yes goes.

engineSuite()

const world = () => searchWorld({ mode: 'manual', answer: () => json(anthropicAnswer()) })

test('the first search of a session asks, with every word that goes out, to whom, and the cost', async () => {
  const { search, gate, requests } = world()
  const first = search()
  await tick(20)
  const [card] = gate.cards()
  const shown = JSON.stringify(card)
  for (const words of ['tide tables', 'High tide today', 'anthropic', 'About 1 cent'])
    expect(shown).toContain(words)
  expect(requests).toEqual([])
  await gate.answer('session')
  expect((await first).state).toBe('ok')

  // "For this session" covers other words through the same connection.
  expect((await search({ ...ASKED, query: 'moon' })).state).toBe('ok')
  expect(gate.cards()).toHaveLength(1)
})

test('a no sends nothing; another connection asks anew; one that changes under a card isn’t used', async () => {
  const { search, gate, requests, db } = world()
  const refused = search()
  await gate.answer('deny')
  expect((await refused).state).toBe('error')
  expect(requests).toEqual([])

  const allowed = search()
  await gate.answer('session')
  expect((await allowed).state).toBe('ok')
  db.sqlite.exec("UPDATE model_providers SET origin = 'https://other.example'")
  const moved = search()
  await tick(20)
  expect(gate.cards()).toHaveLength(3)
  db.sqlite.exec("UPDATE model_providers SET origin = 'https://third.example'")
  await gate.answer('once')
  expect((await moved).state).toBe('error')
  expect(requests).toHaveLength(1)
})

test('hidden marks and line breaks are gone before anybody sees the words or gets them', async () => {
  const { search, gate, requests } = world()
  const searching = search({ query: 'tide\u202E\ntables', need: ' a\u200Bb ' })
  await gate.answer('once')
  await searching
  expect(JSON.stringify(gate.cards())).toContain('tide tables')
  expect(JSON.stringify(requests[0]!.body)).toContain('Search words: tide tables\\n')
  for (const args of [
    {},
    { query: 'a' },
    { ...ASKED, more: 1 },
    { ...ASKED, query: '\u200B' },
    { ...ASKED, query: 'x'.repeat(201) },
  ])
    // prettier-ignore
    expect((await search(args)).state).toBe('error')
  expect(gate.cards()).toHaveLength(1)
})
