import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// RT.U1-9: the pages drifted apart because each sheet wrote its own card, button and field. The base rule of a shared
// part stands in one file, and that file loads before the pages that adjust it.
const here = import.meta.dirname
const sheets = readdirSync(here, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.css'))
  .map((file) => ({ file, css: readFileSync(join(here, file), 'utf8') }))

/** Every selector of a sheet that is one shared class alone, `:is(...)` lists included. */
function bareParts(css: string): string[] {
  const parts: string[] = []
  // At-rules may adjust a part for a width; only the plain rules, which start a line, give its base.
  for (const rule of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^([^\s{}@][^{}@]*)\{/gm)) {
    const list = rule[1]!.replace(/\s+/g, ' ').replace(/:is\(([^()]*)\)(?= ?(?:,|$))/g, '$1')
    for (const selector of list.split(',')) {
      const bare = /^(?:\[data-ui='bold'\] |\.bold-settings-page )?(\.[\w-]+)$/.exec(
        selector.trim(),
      )
      if (bare) parts.push(bare[1]!)
    }
  }
  return parts
}

test.each([
  ['.page', 'bold-page.css'],
  ['.bold-page', 'bold-page.css'],
  ['.card', 'bold-page.css'],
  ['.chip', 'bold-page.css'],
  ['.seg', 'bold-page.css'],
  ['.field', 'bold-page.css'],
  ['.link', 'bold-page.css'],
  ['.check', 'bold-page.css'],
  ['.dialog', 'bold-page.css'],
  ['.btn', 'bold-base.css'],
])('%s has its base rule in one sheet', (part, home) => {
  expect(sheets.filter(({ css }) => bareParts(css).includes(part)).map(({ file }) => file)).toEqual(
    [home],
  )
})

test('the shared sheet loads before the app and every page sheet', () => {
  const main = readFileSync(join(here, '../main.tsx'), 'utf8')
  const shared = main.indexOf("import './bold/bold-page.css'")
  expect(shared).toBeGreaterThan(-1)
  expect(shared).toBeLessThan(main.indexOf("from './App.tsx'"))
})

// docs/bugs/v2.md: in a column, a flex basis is a height.
test('the new-password boxes take no flex basis from the unlock row', () => {
  const css = readFileSync(join(here, 'bold-security.css'), 'utf8')
  const rules = [...css.matchAll(/([^{}]*\.bold-security-first input[^{}]*)\{([^}]*)\}/g)]
  expect(rules.length).toBeGreaterThan(0)
  for (const rule of rules) expect(rule[2]).not.toMatch(/\bflex(-basis)?:/)
})
