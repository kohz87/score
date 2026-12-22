import fc from 'fast-check'
import { expect, test } from 'vitest'
import { protectedClasses } from './protected-surfaces.ts'
import { OUTSIDE_PROTECTED, sanitiseCss } from './sanitise.ts'

// R7-6d: no custom look reaches what a person agrees to when an agent is moved from Hermes: what stays there, what starts
// strict, and the commands. That the parts carry `data-protected` is in styles/protected.test.ts; a hostile look in a real
// browser is in e2e/v2-move-from-hermes.spec.ts.

const parts = ['dialog', 'stays', 'reset', 'commands', 'twice', 'instead'].map(
  (part) => `bold-move-${part}`,
)
const declaration = fc.constantFrom(
  ...['display: none', 'opacity: 0', 'color: #ffffff', 'content: "Nothing"', 'font-size: 0'],
  ...['visibility: hidden', 'background: #ffffff', 'max-height: 0', 'transform: scale(0)'],
)
const reach = fc.constantFrom('', 'main ', 'dialog > ', ':is(p, div) ', 'body:has(button) ')
const pseudo = fc.constantFrom('', '::before', '::after', ' *', ' > li', ' code', ':hover')

test('R7-6d: a look can’t name what a move asks a person to agree to, and stops outside it', () => {
  for (const part of parts) expect(protectedClasses).toContain(part)
  fc.assert(
    fc.property(
      reach,
      fc.constantFrom(...parts, 'p'),
      pseudo,
      declaration,
      (at, part, after, what) => {
        const target = part === 'p' ? part : `.${part}`
        const out = sanitiseCss(`${at}${target}${after} { ${what} !important; }`, {
          confine: true,
        }).css
        expect(out).not.toMatch(/bold-move|content|important/)
        for (const line of out.split('\n').filter((text) => text.includes('{')))
          expect(line).toContain(OUTSIDE_PROTECTED)
      },
    ),
    { numRuns: 120 },
  )
})
