import fc from 'fast-check'
import { expect, test } from 'vitest'
import { movedPath } from './old-links.ts'

// RT.U1-3: the moved addresses. Every route the table names lands on its new address, with its query and hash kept.

const LIST = [
  '/b/tasks/recipes',
  '/b/recipes',
  '/b/settings/recipes',
  '/workflows',
  '/now/flow/workflows',
]
const RUN = ['/runs/', '/b/runs/', '/now/flow/']

// Any id as an address carries it: encoded, and never a dot segment (a URL would resolve those away).
const idArb = fc
  .string({ minLength: 1, maxLength: 16, unit: 'grapheme' })
  .filter((id) => id !== '.' && id !== '..' && id.toLowerCase() !== 'workflows')
  .map((id) => encodeURIComponent(id))
const searchArb = fc
  .array(fc.tuple(fc.stringMatching(/^[a-z]{1,6}$/), fc.string({ maxLength: 8 })), { maxLength: 4 })
  .map((pairs) => {
    const query = new URLSearchParams(pairs).toString()
    return query ? `?${query}` : ''
  })
const hashArb = fc
  .option(fc.stringMatching(/^[a-z0-9-]{1,10}$/), { nil: undefined })
  .map((h) => (h ? `#${h}` : ''))

function entries(search: string): [string, string][] {
  return [...new URLSearchParams(search).entries()]
}

test('every moved address lands on a page that is not moved again (one hop, no loop)', () => {
  fc.assert(
    fc.property(fc.constantFrom(...LIST), idArb, searchArb, hashArb, (base, id, search, hash) => {
      const runs = RUN.map((prefix) => `${prefix}${id}`)
      for (const path of [base, `${base}/${id}`, ...runs, '/b/tasks/repeating']) {
        const target = movedPath(path, search, hash)
        expect(target).not.toBeNull()
        const url = new URL(target!, 'http://score.test')
        expect(movedPath(url.pathname, url.search, url.hash)).toBeNull()
      }
    }),
    { numRuns: 200 },
  )
})

test('a list or id address keeps its query and hash exactly', () => {
  fc.assert(
    fc.property(fc.constantFrom(...LIST), idArb, searchArb, hashArb, (base, id, search, hash) => {
      expect(movedPath(base, search, hash)).toBe(`/b/workflows${search}${hash}`)
      expect(movedPath(`${base}/${id}`, search, hash)).toBe(`/b/workflows/${id}${search}${hash}`)
    }),
    { numRuns: 200 },
  )
})

test('a run address keeps every other parameter and hash, and sets run to its id', () => {
  fc.assert(
    fc.property(fc.constantFrom(...RUN), idArb, searchArb, hashArb, (prefix, id, search, hash) => {
      const target = movedPath(`${prefix}${id}`, search, hash)!
      const url = new URL(target, 'http://score.test')
      expect(url.pathname).toBe('/b/workflows')
      expect(url.hash).toBe(hash)
      const expected = entries(search).filter(([key]) => key !== 'run')
      expected.push(['run', decodeURIComponent(id)])
      const kept = entries(url.search)
      expect(kept.filter(([key]) => key !== 'run')).toEqual(
        expected.filter(([key]) => key !== 'run'),
      )
      expect(kept.filter(([key]) => key === 'run')).toEqual([['run', decodeURIComponent(id)]])
    }),
    { numRuns: 200 },
  )
})

test('an old address has moved in any case, as the routes match any case; the id keeps its own', () => {
  const casing = fc.array(fc.boolean(), { minLength: 24, maxLength: 24 })
  const recase = (text: string, up: boolean[]) =>
    [...text].map((char, i) => (up[i % up.length] ? char.toUpperCase() : char)).join('')
  fc.assert(
    fc.property(fc.constantFrom(...LIST), idArb, casing, searchArb, (base, id, up, search) => {
      expect(movedPath(recase(base, up), search, '')).toBe(`/b/workflows${search}`)
      expect(movedPath(`${recase(base, up)}/${id}`, search, '')).toBe(`/b/workflows/${id}${search}`)
      for (const prefix of RUN)
        expect(movedPath(`${recase(prefix, up)}${id}`, search, '')).toBe(
          movedPath(`${prefix}${id}`, search, ''),
        )
      expect(movedPath(recase('/b/tasks/repeating', up), search, '')).toBe(
        `/b/workflows/scheduled${search}`,
      )
    }),
    { numRuns: 200 },
  )
  expect(movedPath('/Runs/Brief-A', '?x=1', '')).toBe('/b/workflows?x=1&run=Brief-A')
  expect(movedPath('/now/flow/Workflows', '', '')).toBe('/b/workflows')
})

test('the table: repeating, runs and the list addresses', () => {
  expect(movedPath('/b/tasks/repeating', '?agent=a1&new=1', '')).toBe(
    '/b/workflows/scheduled?agent=a1&new=1',
  )
  expect(movedPath('/b/tasks/recipes/', '', '')).toBe('/b/workflows')
  expect(movedPath('/now/flow/workflows', '', '')).toBe('/b/workflows')
  expect(movedPath('/now/flow/workflows/lead-decides', '', '')).toBe('/b/workflows/lead-decides')
  expect(movedPath('/now/flow/brief-1', '?x=1', '#top')).toBe('/b/workflows?x=1&run=brief-1#top')
  expect(movedPath('/runs/brief-1', '?run=old&keep=2', '')).toBe('/b/workflows?run=brief-1&keep=2')
  expect(movedPath('/runs/a%20b', '', '')).toBe('/b/workflows?run=a+b')
  // A segment that does not decode is used as it stands.
  expect(movedPath('/runs/100%', '', '')).toBe('/b/workflows?run=100%25')
})

test('addresses that have not moved return null', () => {
  expect(movedPath('/b/workflows', '', '')).toBeNull()
  expect(movedPath('/b/workflows/scheduled', '', '')).toBeNull()
  expect(movedPath('/b/tasks/repeating/x', '', '')).toBeNull()
  expect(movedPath('/b/tasks/recipes/a/b', '', '')).toBeNull()
  expect(movedPath('/runs/', '', '')).toBeNull()
  expect(movedPath('/runs/a/b', '', '')).toBeNull()
  expect(movedPath('/now/flow/', '', '')).toBeNull()
  expect(movedPath('/', '', '')).toBeNull()
})

test('a workflow id of the server form never equals a reserved address word', () => {
  // The server makes ids as `wf-` and 8 hex digits (apps/server/src/domain/workflows/definitions.ts:207).
  const reserved = ['scheduled', 'runs', 'new', 'lead-decides']
  fc.assert(
    fc.property(fc.stringMatching(/^[0-9a-f]{8}$/), (hex) => {
      expect(reserved).not.toContain(`wf-${hex}`)
    }),
    { numRuns: 200 },
  )
})
