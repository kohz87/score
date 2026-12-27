import { APP_FACTS_MAX } from '@score/contract'
import { expect, test } from 'vitest'
import { allPages } from '../../src/phone/api/outside-memory.ts'

const item = (n: number) => ({ id: String(n), text: `fact ${n}`, source: '', at: '2026-12-01T00:00:00.000Z' }) // prettier-ignore

test('all pages in their order, and never one after another for ever', async () => {
  const three = await allPages((cursor) => {
    const n = Number(cursor ?? 0)
    return Promise.resolve({ items: [item(n)], nextCursor: n === 2 ? null : String(n + 1) })
  })
  expect(three.map(({ id }) => id)).toEqual(['0', '1', '2'])
  // An empty page that names itself, one that always names a new one, and full ones without end.
  let asked = 0
  const count = (cursor: string | null) => ((asked += 1), cursor)
  expect(await allPages((at) => Promise.resolve({ items: [], nextCursor: count(at) ?? 'same' }))).toEqual([]) // prettier-ignore
  expect(asked).toBe(2)
  asked = 0
  await allPages((at) => (count(at), Promise.resolve({ items: [], nextCursor: String(asked) })))
  expect(asked).toBe(50)
  const page = Array.from({ length: 100 }, (_, n) => item(n))
  asked = 0
  expect(await allPages((at) => (count(at), Promise.resolve({ items: page, nextCursor: String(asked) })))).toHaveLength(APP_FACTS_MAX) // prettier-ignore
})
