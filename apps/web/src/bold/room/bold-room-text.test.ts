import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// RT.U1-11: colours of the conversation that no screen test measures, read from the style sheets themselves.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const tokens = read('../tokens.css')
const room = read('./bold-room-text.css')
const [dark, light] = [
  tokens.slice(0, tokens.indexOf('color-scheme: dark')),
  tokens.slice(tokens.indexOf('color-scheme: dark')),
]

const colour = (theme: string, name: string) =>
  new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`).exec(theme)![1]!
const light1 = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: string, b: string) => {
  const [high, low] = [light1(a), light1(b)].sort((x, y) => y - x)
  return (high! + 0.05) / (low! + 0.05)
}
const inRule = (selector: string, property: string) => {
  const at = room.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  const rule = room.slice(at, room.indexOf('}', at))
  return new RegExp(`[\\s;{]${property}:\\s*var\\(--([\\w-]+)\\)`).exec(rule)![1]!
}

// Bug 294: the words of "Start plan" had the colour of the button in both themes.
test('the words of the Start plan button can be read on it, dark and light', () => {
  const words = inRule('.chat-plan-start-button', 'color')
  const button = inRule('.chat-plan-start-button', 'background')
  for (const theme of [dark, light])
    expect(contrast(colour(theme!, words), colour(theme!, button))).toBeGreaterThan(4.5)
})

test('lines in and out of a step’s change, and a failed run, can be read on the ground', () => {
  for (const theme of [dark, light])
    for (const selector of [
      '.chat-step-detail .tok-added',
      '.chat-step-detail .tok-removed',
      '.chat-run-ending--failed',
    ])
      expect(
        contrast(colour(theme!, inRule(selector, 'color')), colour(theme!, 'bg')),
      ).toBeGreaterThan(4.5)
})
