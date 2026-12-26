import fc from 'fast-check'
import { expect, test } from 'vitest'
import { protectedClasses } from './protected-surfaces.ts'
import { OUTSIDE_PROTECTED, sanitiseCss } from './sanitise.ts'

// R3-16b: no custom look reaches a part of the card of a Score agent's question. Its classes can't be named, and what a
// look says about anything else stops at the card. That the parts carry `data-protected` is in styles/protected.test.ts;
// a hostile look in a real browser is in e2e/score-card.spec.ts.

const parts = ['', '-call', '-why', '-place', '-until', '-answers', '-grant', '-fact']
  .map((part) => `score-approval${part}`)
  .concat(
    'score-approval-list',
    'score-list-what',
    'score-list-who',
    'score-list-said',
    'score-list-tick',
  )
const declaration = fc.constantFrom(
  ...['display: none', 'opacity: 0', 'color: #ffffff', 'content: "Approved"', 'font-size: 0'],
  ...['visibility: hidden', 'background: #ffffff', 'max-height: 0', 'transform: scale(0)'],
)
const reach = fc.constantFrom(
  ...['', 'main ', '.card > ', 'html[data-look] ', ':is(p, div)', 'body:has(button) '],
)
const pseudo = fc.constantFrom('', '::before', '::after', ' *', ' > code', ':hover')

test('R3-16b: a look can’t name a part of the card, and its other rules stop outside it', () => {
  for (const part of parts) expect(protectedClasses).toContain(part)
  fc.assert(
    fc.property(
      fc.array(fc.tuple(reach, fc.constantFrom(...parts), pseudo, declaration, fc.boolean()), {
        minLength: 1,
        maxLength: 4,
      }),
      (rules) => {
        const css = rules
          .map(([before, part, after, what, byTag]) => {
            const target = byTag ? 'p' : `.${part}`
            return `${before}${target}${after} { ${what} !important; }`
          })
          .join('\n')
        const out = sanitiseCss(css, { confine: true }).css
        expect(out).not.toContain('score-approval')
        expect(out).not.toMatch(/content|important/)
        for (const line of out.split('\n').filter((text) => text.includes('{')))
          expect(line).toContain(OUTSIDE_PROTECTED)
      },
    ),
    { numRuns: 120 },
  )
})
