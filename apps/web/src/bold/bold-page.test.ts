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
    // Between the selectors, not inside an `:is(...)`.
    for (const selector of rule[1]!.replace(/\s+/g, ' ').split(/,(?![^()]*\))/)) {
      // What stands before a list belongs to each of its names: `.foot :is(a, .link)` is a link in a foot, not every link.
      const [, before = '', list = selector] = /^(.*):is\(([^()]*)\)$/.exec(selector.trim()) ?? []
      for (const name of list.split(',')) {
        const bare = /^(?:\[data-ui='bold'\] |\.bold-settings-page )?(\.[\w-]+)$/.exec(
          `${before}${name.trim()}`,
        )
        if (bare) parts.push(bare[1]!)
      }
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

test('a base rule is found alone and in a list, and what stands in another part is none', () => {
  const sheet = (selector: string) => bareParts(`${selector} {\n  color: red;\n}\n`)
  expect(sheet("[data-ui='bold'] .link")).toEqual(['.link'])
  expect(sheet("[data-ui='bold'] .foot a,\n[data-ui='bold'] .link")).toEqual(['.link'])
  expect(sheet("[data-ui='bold'] :is(.btn, .link)")).toEqual(['.btn', '.link'])
  expect(sheet(':is(.btn, .link), .bold-settings-page .card')).toEqual(['.btn', '.link', '.card'])
  expect(sheet("[data-ui='bold'] .foot :is(a, .link)")).toEqual([])
  expect(sheet("[data-ui='bold'] .foot :is(a, .link, .btn)")).toEqual([])
  expect(sheet("[data-ui='bold'] :is(.btn, .link):disabled")).toEqual([])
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
