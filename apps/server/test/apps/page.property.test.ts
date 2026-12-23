import fc from 'fast-check'
import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { appPage, GUARD } from '../../src/apps/page.ts'

/** The app inside Score's page, as the browser reads the attribute. */
const heldIn = (page: string): string =>
  /srcdoc="([^"]*)"><\/iframe><\/body><\/html>$/
    .exec(page)![1]!
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
const hashesOf = (policy: string): string[] =>
  [.../script-src ([^;]*)/.exec(policy)![1]!.matchAll(/'sha256-([^']*)'/g)].map(([, hash]) => hash!)
const hashOf = (text: string) => createHash('sha256').update(text).digest('base64')

const piece = fc.oneof(
  fc.string({ maxLength: 10 }),
  fc.constantFrom('<!--', '-->', '--!>', '<!-->', '<!x', '<?', '</', '>', '"', "'", '=', '/', '\0', '\r\n', '\r', ' '), // prettier-ignore
  fc.constantFrom('<script>', '</script>', '<SCRIPT\n>', '</script x="', '<script/', '<script type="module">', '<script type=text/plain>', "<script src='//a'>", '<script type=importmap>', '<script language=vbscript>'), // prettier-ignore
  fc.constantFrom('<svg>', '<style>', '</style>', '<textarea>', '</textarea>', '<title>', '<plaintext>', '<p title="', '<a href="java&#115;cript:x()">', '<b onclick=x()>'), // prettier-ignore
  fc.constantFrom('x()', "'use strict'", "'use strict'\n", 'import a from "b"', 'export {}', 'function self(){}', '}).call();'), // prettier-ignore
)

test('U3-1c: whatever the page holds, each script the policy lets run is one of its own that begins with the guard', () => {
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 14 }), (pieces) => {
      const { page, policy } = appPage(pieces.join(''))
      const held = heldIn(page)
      // Every text that stands between a start and an end of a script, whichever of them the browser pairs.
      const starts = [...held.matchAll(/<script[^>]*>/gi)].map((one) => one.index + one[0].length)
      const ends = [...held.matchAll(/<\/script/gi)].map((one) => one.index)
      const texts = new Map(
        starts.flatMap(
          (from) =>
          ends.filter((to) => to >= from).map((to) => [hashOf(held.slice(from, to)), held.slice(from, to)]), // prettier-ignore
        ),
      )
      for (const hash of hashesOf(policy)) {
        const text = texts.get(hash)
        expect(text, 'a hash of something that is not in the page').toBeDefined()
        expect(text!.startsWith(GUARD) || text!.startsWith(`'use strict';${GUARD}`)).toBe(true)
      }
      expect(policy).not.toMatch(
        /unsafe-(?:eval|hashes)|strict-dynamic|script-src[^;]*unsafe-inline/,
      )
      // One attribute holds the app: it can't end Score's own page around it.
      expect(page.match(/srcdoc="/g)!.length).toBe(1)
    }),
    { numRuns: 1000 },
  )
})

test('text and markup without anything to run come through unchanged', () => {
  const plain = fc.constantFrom('<p class="a">', '</p>', 'text & more', '<!-- <script>x</script> -->', '<style>a>b{}</style>', '<title>a</title>', '<img alt="<script>">', '<textarea><script>x</script></textarea>', '<br/>', '\n') // prettier-ignore
  fc.assert(
    fc.property(fc.array(plain, { maxLength: 12 }), (pieces) => {
      const html = pieces.join('')
      const { page, policy, left } = appPage(html)
      expect(heldIn(page).endsWith(html)).toBe(true)
      expect(left).toEqual([])
      expect(policy).toContain("script-src 'none'")
    }),
    { numRuns: 200 },
  )
})

test('a long hostile page is read in a time that grows with its length', () => {
  for (const part of [
    '<script>',
    '<!--',
    '<a ',
    '<p x="',
    '</',
    '<script><!--',
    "'use strict'/**/",
    '<b a=1',
    '&#x6a;',
    '<style>',
  ])
    // prettier-ignore
    for (const start of ['', '<script>', '<p ', '<a href="']) {
      const from = performance.now()
      appPage(start + part.repeat(100_000) + (start === '<script>' ? '</script>' : ''))
      expect(performance.now() - from, start + part).toBeLessThan(5_000)
    }
})
