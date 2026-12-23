import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { numbered, saveNew } from './save-new.ts'

afterEach(() => vi.unstubAllGlobals())

// That the server refuses a taken name, whatever stands there: new-file-folders.property.test.ts (server).
test('a name that the server says is taken is never insisted on: the next free number is used (RT.U1-21e)', async () => {
  const names = fc.constantFrom('page.html', 'a/b.c/page', '.hidden', 'page-2.html', 'x.tar.gz')
  await fc.assert(
    fc.asyncProperty(names, fc.nat({ max: 12 }), fc.boolean(), async (name, count, folders) => {
      const there = new Set(Array.from({ length: count }, (_, n) => numbered(name, n + 1)))
      const before = new Set(there)
      vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
        const path = new URL(input, 'http://x').searchParams.get('path')!
        expect(JSON.parse(String(init.body))).toMatchObject({ etag: null })
        if (there.has(path))
          return Promise.resolve(
            Response.json(
              { error: { code: folders ? 'not_a_file' : 'exists', message: 'x' } },
              { status: folders ? 400 : 409 },
            ),
          )
        there.add(path)
        return Promise.resolve(Response.json({ etag: 'e', size: 1 }))
      })
      const saved = await saveNew('builder', '/data', name, 'x')
      expect(before.has(saved)).toBe(false)
      expect(there.size).toBe(count + 1)
    }),
    { numRuns: 60 },
  )
})

test('the number stands before the ending, and names in one series never meet', () => {
  expect(numbered('page.html', 1)).toBe('page.html')
  expect(numbered('site/page.html', 2)).toBe('site/page-2.html')
  expect(numbered('.hidden', 2)).toBe('.hidden-2')
  expect(numbered('a.b/notes', 3)).toBe('a.b/notes-3')
  fc.assert(
    fc.property(fc.string({ minLength: 1 }), fc.integer({ min: 2, max: 50 }), (name, n) => {
      const all = Array.from({ length: n }, (_, at) => numbered(name, at + 1))
      expect(new Set(all).size).toBe(n)
    }),
  )
})

test('any other refusal ends it at once', async () => {
  const fetch = vi.fn(() =>
    Promise.resolve(Response.json({ error: { code: 'changed', message: 'x' } }, { status: 409 })),
  )
  vi.stubGlobal('fetch', fetch)
  await expect(saveNew('builder', '/data', 'a.md', 'x')).rejects.toMatchObject({ code: 'changed' })
  expect(fetch).toHaveBeenCalledOnce()
  // What the server says of a folder in the name that is a link (RT.U1-24c).
  fetch.mockImplementation(() =>
    Promise.resolve(Response.json({ error: { code: 'bad_path', message: 'x' } }, { status: 400 })),
  )
  await expect(saveNew('builder', '/data', 'link/a.md', 'x')).rejects.toMatchObject({
    code: 'bad_path',
  })
  expect(fetch).toHaveBeenCalledTimes(2)
})
