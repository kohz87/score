import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { contrast } from './contrast.ts'

// The arrow of a pill select is a picture with a colour of its own, while the pill follows the look: in the dark look the
// arrow was ink on ink (the Customizer's page picker), and white on white on the inverted pill.
const css = readFileSync(join(import.meta.dirname, 'select.css'), 'utf8')
const arrow = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return `#${/stroke='%23([\dA-F]{6})'/.exec(css.slice(at, css.indexOf('}', at)))![1]!}`
}
const inDark = "[data-ui='bold']:not([data-look='light'])"

const tokens = readFileSync(join(import.meta.dirname, '..', 'bold', 'tokens.css'), 'utf8')
const token = (look: 'dark' | 'light', name: string) => {
  const at = tokens.indexOf(
    look === 'dark' ? "[data-ui='bold'] {" : "[data-ui='bold'][data-look='light'] {",
  )
  return new RegExp(`${name}: (#[\\da-f]{6});`).exec(tokens.slice(at))![1]!
}

// A pill is the look's panel or field; inverted, it is the look's ink.
test.each([
  ['light', '.score-select', '.score-select--dark'],
  ['dark', `${inDark} .score-select`, `${inDark} .score-select--dark`],
] as const)('the arrow of a select reads on its pill in the %s look', (look, plain, inverted) => {
  for (const pill of ['--panel', '--field'])
    expect(contrast(arrow(plain), token(look, pill))).toBeGreaterThanOrEqual(4.5)
  expect(contrast(arrow(inverted), token(look, '--ink'))).toBeGreaterThanOrEqual(4.5)
})
