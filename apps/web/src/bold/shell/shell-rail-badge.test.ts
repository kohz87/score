import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

test('the number on a rail item begins beside its icon, so more digits grow away from it', () => {
  const css = readFileSync(join(import.meta.dirname, 'shell-rail.css'), 'utf8')
  const rule = /\.bold-nav-count \{([^}]*)\}/.exec(css)![1]!
  // The icon is 18px and centred. Held by its right edge, two digits lay over it.
  expect(rule).toMatch(/left: calc\(50% \+ 9px\);/)
  expect(rule).not.toMatch(/\bright:/)
})
