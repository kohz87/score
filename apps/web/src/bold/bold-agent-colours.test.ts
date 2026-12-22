import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { contrast, declarations } from '../styles/contrast-pairs.ts'

// docs/bugs/v2.md: after Search's "Switch to dark" on a light device the agent colours kept their light values. The shell
// declares both halves for each of its looks, so nothing is left to the device's setting.
const css = readFileSync(`${__dirname}/tokens.css`, 'utf8')
const block = (selector: string) => declarations(css, selector)
const dark = block("[data-ui='bold']")
const light = { ...dark, ...block("[data-ui='bold'][data-look='light']") }

test.each([
  ['dark', dark],
  ['light', light],
])('agent text reads at 4.5:1 or more in the %s shell', (_look, tokens) => {
  const value = (name: string): string => {
    const raw = tokens[name]
    expect(raw, name).toBeDefined()
    const ref = /^var\((--[\w-]+)\)$/.exec(raw!)
    return ref ? value(ref[1]!) : raw!
  }
  for (const agent of ['violet', 'jade', 'saffron', 'coral'])
    for (const ground of [`agent-${agent}-tint`, 'bg', 'panel', 'deep'])
      expect(
        contrast(value(`--agent-${agent}-text`), value(`--${ground}`)),
        `${agent} on ${ground}`,
      ).toBeGreaterThanOrEqual(4.5)
})

test('the "for you" card resolves the shared text colours from its own flipped names', () => {
  const cards = readFileSync(`${__dirname}/room/bold-room-needs.css`, 'utf8')
  for (const agent of ['violet', 'jade', 'saffron', 'coral'])
    expect(cards).toContain(`--agent-${agent}-text: var(--agent-${agent}-name);`)
})
