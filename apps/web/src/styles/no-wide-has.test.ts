import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const SRC = join(import.meta.dirname, '..')
const NAMED = /[.#[]|^[a-z]|::/i

/** Cuts at the signs that stand outside every bracket. */
function cut(text: string, at: RegExp) {
  const parts = ['']
  let depth = 0
  for (const sign of text) {
    if ('(['.includes(sign)) depth++
    if (')]'.includes(sign)) depth--
    if (depth === 0 && at.test(sign)) parts.push('')
    else parts[parts.length - 1] += sign
  }
  return parts.map((part) => part.trim()).filter(Boolean)
}
/** What a part says it is, without what it says it is not. */
function bare(part: string): string {
  const not = part.indexOf(':not(')
  if (not < 0) return part
  let depth = 0
  let end = not + 4
  do {
    if (part[end] === '(') depth++
    if (part[end] === ')') depth--
    end++
  } while (depth > 0 && end < part.length)
  return bare(part.slice(0, not) + part.slice(end))
}
/** `x:has(y) > *`: whatever changes below x, the browser looks at every element there is. */
const isWide = (selector: string) =>
  cut(selector, /,/).some((one) => {
    const parts = cut(one, /[\s>+~]/)
    return parts.slice(0, -1).join(' ').includes(':has(') && !NAMED.test(bare(parts.at(-1)!))
  })

// Two such rules made each letter typed in a long chat cost the whole page's styles again (docs/bugs/v2.md).
test('no rule asks with :has() for children of any kind', () => {
  const wide = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.css'))
    .flatMap((path) =>
      readFileSync(join(SRC, path), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(/[{};]/)
        .filter((text) => text.includes(':has(') && isWide(text))
        .map((text) => `${path}: ${text.trim()}`),
    )
  expect(wide).toEqual([])
})

test.each([
  ['.a:has(> .b) > *', true],
  ['.a:has(> .b) > :not(.b)', true],
  ['.c, .a:has(> b + span:not([class])) :first-child', true],
  ['.a:has(> .b) > .c', false],
  ['.a:has(> .b) > span', false],
  ['.a > b:has(+ span:not([class]))', false],
  ['.a > .b ~ *', false],
])('%s', (selector, wide) => expect(isWide(selector)).toBe(wide))
