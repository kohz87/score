import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const css = readFileSync(join(import.meta.dirname, 'customizer-colours.css'), 'utf8')

test('the words under a colour wrap instead of being cut', () => {
  const hint = /\.cz-color-hint \{([^}]*)\}/.exec(css)![1]!
  expect(hint).not.toMatch(/nowrap|ellipsis|overflow/)
})

test('a colour fills its rounded button, without the browser’s own square edge in it', () => {
  for (const part of ['-webkit-color-swatch', '-moz-color-swatch'])
    expect(css).toMatch(
      new RegExp(`\\.cz-color-picker::${part} \\{[^}]*border: 0;[^}]*border-radius: 10px`),
    )
})
