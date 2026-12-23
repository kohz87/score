import fc from 'fast-check'
import { expect, test } from 'vitest'
import { PAGE_GUARD } from '../../src/http/page-guard.ts'
import { pageAround } from '../../src/http/page-view.ts'

const piece = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.constantFrom(
    '"',
    '&quot;',
    '&',
    '</iframe>',
    '"></iframe><script>x()</script>',
    '<p>text</p>',
  ),
  fc.constantFrom('<link rel=preconnect href=//a>', '<LINK/rel=x>', '<link\nrel=x>', '<linked>'),
  fc.constantFrom('<iframe srcdoc="<link rel=x>">', '<IFRAME src=x>', '<base href="//a">'),
)

test('U11-f: whatever a file holds, it stays inside the frame, with no link and no frame of its own', () => {
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 8 }), fc.boolean(), (pieces, scripts) => {
      const file = pieces.join('')
      const page = pageAround(file, scripts)
      // One attribute holds the file: up to the first quote, and after it only the end of Score's own page.
      const [, held] =
        /<iframe sandbox(?:="allow-scripts")? title="Preview" srcdoc="([^"]*)"><\/iframe><\/body><\/html>$/.exec(
          page,
        )!
      expect(page.match(/<iframe/gi)!.length).toBe(1 + (held!.match(/<iframe/gi)?.length ?? 0))
      const text = held!.replaceAll('&quot;', '"').replaceAll('&amp;', '&')
      expect(text.replace(PAGE_GUARD, '')).not.toMatch(/<\/?(?:link|iframe)[\s/>]/i)
      // The first base counts, and it is Score's.
      expect(text).toMatch(/^<base href="about:srcdoc">/)
      // Score's guard is there when scripts run, before anything of the file, and only then.
      expect(text.indexOf(`<script>${PAGE_GUARD}</script>`) > 0).toBe(scripts)
      if (!/link|iframe/i.test(file)) expect(text.endsWith(file)).toBe(true)
    }),
    { numRuns: 500 },
  )
})
