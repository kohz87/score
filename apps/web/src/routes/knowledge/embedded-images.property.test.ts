import fc from 'fast-check'
import { expect, test } from 'vitest'
import { embeddedImages } from './knowledge-images.ts'

// One odd line must not hold up the page: an agent can write any text. The same bound as on the server
// (`apps/server/test/knowledge/linear-time.test.ts`); the pattern alone took ten seconds.

const SIGNS = 252_000
const MOST_MS = 1500
const PATTERN = /!\[([^\]\n]*)\]\((data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]*)\)/g
const IMAGE = '![a](data:image/png;base64,AAAA)'
const PIECES = ['![', '!', '[', ']', '](data:image/', '](data:image/png;base64,', 'png', ';base64,', 'AA=', ')', '(', ' ', '\n', 'x', IMAGE] // prettier-ignore

test('a long line of any odd piece takes no longer than its length', () => {
  for (const unit of [...PIECES, '![](data:image/png;base64,', '![](data:image/', 'data:image/'])
    for (const front of ['', '![', IMAGE, '![](data:image/png;base64,'])
      for (const end of ['', ']', ')', '](data:image/png;base64,AA)']) {
        const text = front + unit.repeat(SIGNS / unit.length) + end
        const from = performance.now()
        embeddedImages(text)
        expect(performance.now() - from, JSON.stringify([front, unit, end])).toBeLessThan(MOST_MS)
      }
}, 60_000)

test('the same pictures as the pattern finds', () => {
  const text = fc.array(fc.constantFrom(...PIECES), { maxLength: 14 }).map((all) => all.join(''))
  fc.assert(
    fc.property(text, (line) => {
      const wanted = [...line.matchAll(PATTERN)].map(({ index, 0: all, 1: alt, 2: uri }) => ({
        ...{ from: index, to: index + all.length, alt, uri },
      }))
      expect(embeddedImages(line)).toEqual(wanted)
    }),
    { numRuns: 20_000 },
  )
})
