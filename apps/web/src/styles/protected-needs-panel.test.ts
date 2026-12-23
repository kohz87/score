import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { KNOWN_OVERLAYS } from '../themes/guard-overlays.ts'
import { protectedClasses } from '../themes/protected-surfaces.ts'
import { sanitiseCss } from '../themes/sanitise.ts'

const css = (path: string) => readFileSync(join(__dirname, path), 'utf8')

// RT.U1-30: the bell and its panel are where a person is asked. No theme may name, hide, move or cover them.
test('the bell and its panel are protected, and a theme’s rules for them are dropped', () => {
  expect(KNOWN_OVERLAYS.split(', ')).toContain('.bold-needs-panel')
  for (const name of ['bold-bell', 'bold-needs-panel']) {
    expect(protectedClasses).toContain(name)
    const { css: kept } = sanitiseCss(`.${name} { display: none }`)
    expect(kept).not.toContain(name)
  }
})

test('under a custom look the panel keeps its place, above every other protected surface', () => {
  const rule =
    /\.bold-needs-panel\[data-protected\]\[data-protected='flex'\] \{([^}]*)\}/.exec(
      css('protected-setup.css'),
    )?.[1] ?? ''
  expect(rule).toContain('position: fixed !important')
  expect(rule).toContain('display: flex !important')
  const level = Number(/z-index: (\d+) !important/.exec(rule)?.[1])
  const others = ['protected.css', 'protected-setup.css'].flatMap((file) =>
    [...css(file).matchAll(/z-index: (\d+)/g)].map((match) => Number(match[1])),
  )
  expect(others.filter((other) => other >= level)).toEqual([level])
})
