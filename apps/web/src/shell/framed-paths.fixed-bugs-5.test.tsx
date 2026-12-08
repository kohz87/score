import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { toBoldPath } from './framed-paths.tsx'

// Fixed bug (75921d08, 2.5.0 review): a /runs link keeps its query and #hash, and a malformed %-escape in the run id
// never throws while a link renders.
describe('toBoldPath for run links', () => {
  it('never throws, whatever the run segment holds', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 20 }).filter((text) => !/[/?#]/.test(text)),
        fc.constantFrom('', '?x=1', '?a=b&c=d'),
        fc.constantFrom('', '#step', '#a#b'),
        (segment, query, hash) => {
          expect(typeof toBoldPath(`/runs/${segment}${query}${hash}`)).toBe('string')
        },
      ),
      { numRuns: 100 },
    )
  })

  it('a valid run id is kept (decoded, as the run param), with the query and the first #hash part', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9._ -]{1,16}$/),
        fc.constantFrom('', 'x=1', 'a=b&c=d'),
        fc.constantFrom('', 'step', 'a1'),
        (id, query, hash) => {
          const out = toBoldPath(
            `/runs/${encodeURIComponent(id)}${query ? `?${query}` : ''}${hash ? `#${hash}` : ''}`,
          )
          const [path, tail = ''] = out.split('#')
          expect(tail).toBe(hash)
          expect(path!.startsWith('/b?')).toBe(true)
          const params = new URLSearchParams(path!.slice(3))
          expect(params.get('run')).toBe(id)
          for (const [key, value] of new URLSearchParams(query)) expect(params.get(key)).toBe(value)
        },
      ),
      { numRuns: 100 },
    )
  })

  it('a malformed escape returns the original link untouched', () => {
    fc.assert(
      fc.property(fc.constantFrom('%E0%A4%A', '%', '%zz', 'a%'), (bad) => {
        expect(toBoldPath(`/runs/${bad}`)).toBe(`/runs/${bad}`)
      }),
    )
  })
})
