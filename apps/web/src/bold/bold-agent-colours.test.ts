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

// RT.U1-8: the card is amber on the shell's own ground, so the shell's names apply; under a custom look protected-setup.css
// draws it as the light (dark look) or dark (light look) object, with the other look's names.
const protectedCss = readFileSync(`${__dirname}/../styles/protected-setup.css`, 'utf8')
/** Every declaration of every rule with exactly this selector (the sheet paints the card in one and names in another). */
const allOf = (selector: string) =>
  Object.assign(
    {},
    ...protectedCss.split(/(?<=\})/).map((rule) => declarations(rule, selector)),
  ) as Record<string, string>

test.each([
  [
    'dark',
    dark,
    "html[data-look='custom'] [data-ui='bold'] .bold-request[data-protected]",
    '#ececf1',
  ],
  [
    'light',
    light,
    "html[data-look='custom'] [data-ui='bold'][data-look='light'] .bold-request[data-protected]",
    '#12131a',
  ],
])(
  'names on the "for you" card read in the %s shell, its own look or a custom one',
  (_look, tokens, selector, object) => {
    const flipped = allOf(selector)
    for (const agent of ['violet', 'jade', 'saffron', 'coral']) {
      expect(flipped[`--agent-${agent}-text`], selector).toBe(flipped[`--agent-${agent}-name`])
      expect(contrast(flipped[`--agent-${agent}-text`]!, object), agent).toBeGreaterThanOrEqual(4.5)
      const own = tokens[`--agent-${agent}-name`]!
      expect(contrast(own, tokens['--need-bg']!), agent).toBeGreaterThanOrEqual(4.5)
    }
  },
)

// Edges 3:1 and words 4.5:1 on the amber card and the "you" tag, in both looks.
test.each([
  ['dark', dark],
  ['light', light],
])('the "needs you" card and tag keep their contrast in the %s shell', (_look, tokens) => {
  const value = (name: string) => tokens[`--${name}`]!
  for (const [text, ground] of [
    ['ink', 'need-bg'],
    ['need-title', 'need-bg'],
    ['need-sub', 'need-bg'],
    ['ink', 'need-code-bg'],
    ['need-btn-ink', 'need-btn'],
    ['tag-ink', 'tag-bg'],
  ] as const)
    expect(contrast(value(text), value(ground)), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5)
  for (const [edge, ground] of [
    ['need-line', 'bg'],
    ['need-quiet-line', 'need-bg'],
    ['need-quiet-line', 'bg'],
    ['need-btn-line', 'need-bg'],
  ] as const)
    expect(contrast(value(edge), value(ground)), `${edge} on ${ground}`).toBeGreaterThanOrEqual(3)
})
