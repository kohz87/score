import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { protectedClasses } from '../themes/protected-surfaces.ts'
import { OUTSIDE_PROTECTED, sanitiseCss } from '../themes/sanitise.ts'

// U4-8c: no theme hides, covers or relabels an ask of Code (RT.U4-8).

const ASKS = ['code-ask-dialog', 'code-ask', 'code-ask-answers', 'code-ask-row']
const at = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')

test('U4-8c: each part of an ask is a protected surface and is marked so', () => {
  const markup = ['AskCard', 'AskDialog', 'AskRow'].map((one) => at(`bold/code/${one}.tsx`)).join()
  for (const name of ASKS) {
    expect(protectedClasses, name).toContain(name)
    expect(markup, name).toMatch(new RegExp(`className="${name}"\\s+data-protected="(?:block|flex)"`)) // prettier-ignore
  }
})
test('U4-8c: a look can’t name a part of an ask, and what it says of anything inside stops outside', () => {
  for (const name of [...ASKS, 'code-ask-words', 'code-ask-commits', 'code-ask-risk', 'btn'])
    for (const [before, after] of [
      ['', ''],
      ['dialog ', ' *'],
      ['', '::after'],
    ]) {
      const { css } = sanitiseCss(`${before}.${name}${after} { opacity: 0; }`, { confine: true })
      if (ASKS.includes(name)) expect(css, name).not.toContain(name)
      else if (css.includes('{')) expect(css, name).toContain(OUTSIDE_PROTECTED)
    }
})
test('U4-8c: under a custom look they wear Score’s own pair, and names are read whole', () => {
  const css = at('styles/protected-setup.css').replace(/\s+/g, ' ')
  expect(css).toMatch(
    /:is\(\.code-ask-dialog, \.code-ask-dialog \.code-ask, \.code-ask-row\)\[data-protected\] \{ background-color: #ececf1 !important; color: #12131a !important;/,
  )
  expect(css).toMatch(
    /\.code-ask\[data-protected\] \.code-ask-words \{[^}]*bidi-override !important/,
  )
})
