import { expect, test } from 'vitest'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { about, allRows, lookingWorld, saidIn, script, suggest } from './world.ts'

engineSuite()
withMemory()

test('it reads its sources and suggests, and nothing of it is left but the suggestion', async () => {
  const w = await lookingWorld()
  await w.google()
  const id = w.task('Answer Mei')
  w.set({ look: { sources: ['lists', 'notes', 'mcp:gmail'] } })
  w.model.scripts = script([[['tasks_list', {}]], [['search_threads', { query: 'new' }]]], () =>
    suggest(about(id)),
  )
  const asked = await w.look()
  expect(w.errors).toEqual([])
  expect(saidIn(asked.at(-1)!).map(({ ok }) => ok)).toEqual([true, true])
  expect(asked[0]!.tools.map(({ name }) => name).sort()).toMatchInlineSnapshot(`
    [
      "knowledge_read",
      "knowledge_search",
      "mcp_gmail_get_thread",
      "mcp_gmail_search_threads",
      "rooms_list",
      "tasks_list",
    ]
  `)
  expect(w.open()).toMatchObject([{ title: `Look at ${id}`, outside: true, action: null }])
  expect(allRows(w, 'SELECT outcome FROM home_looks')).toEqual([{ outcome: 'done' }])
  expect(allRows(w, "SELECT 1 FROM score_entries WHERE run_id LIKE 'sr_%'")).toEqual([])
  expect(allRows(w, 'SELECT output FROM runs')).toEqual([{ output: null }])
})
