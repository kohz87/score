import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { approval } from '../../bold/room/needs-inline-helpers.tsx'
import { approvalsQuery } from './queries.ts'

// RT.U1-20: the read of the newest 50 lost a request that waited while 50 newer ones came.

afterEach(() => vi.unstubAllGlobals())

const PAGE = 5

/** The server's list: newest first, in pages, with an optional status. */
function serve(waits: readonly boolean[]) {
  const all = waits
    .map((waiting, n) => ({
      ...approval,
      id: `a${n}`,
      createdAt: new Date(Date.UTC(2026, 9, 24, 9, 0, n)).toISOString(),
      ...(waiting ? {} : { phase: 'decided', status: 'approved', actionable: false }),
    }))
    .toReversed()
  const reads = vi.fn((input: RequestInfo | URL) => {
    const params = new URL(String(input), 'http://score.test').searchParams
    const list = params.get('status') === 'pending' ? all.filter((_, i) => waits.at(-1 - i)) : all
    const from = Number(params.get('cursor') ?? 0)
    const next = from + PAGE
    const body = {
      asOfSeq: 1,
      items: list.slice(from, next),
      nextCursor: next < list.length ? String(next) : null,
    }
    return Promise.resolve(new Response(JSON.stringify(body)))
  })
  vi.stubGlobal('fetch', reads)
  return reads
}

test('every waiting request is read, however many newer ones there are', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.boolean(), { maxLength: 40 }), async (waits) => {
      serve(waits)
      const { data } = await approvalsQuery.fetch(new AbortController().signal)
      const ids = data.map(({ id }) => id)
      expect(new Set(ids).size).toBe(ids.length)
      for (const [n, waiting] of waits.entries()) if (waiting) expect(ids).toContain(`a${n}`)
    }),
  )
})

test('a list that fits one page costs one read', async () => {
  const reads = serve([true, false, true])
  await approvalsQuery.fetch(new AbortController().signal)
  expect(reads).toHaveBeenCalledTimes(1)
})
