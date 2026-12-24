import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { protectedClasses } from '../themes/protected-surfaces.ts'
import { OUTSIDE_PROTECTED, sanitiseCss } from '../themes/sanitise.ts'

// U5-1e: no theme hides, covers or relabels work that waits for the person's Start, nor what the main agent may do by itself (RT.U5-1).

const at = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')

test('U5-1e: the card is a protected surface, and a look says nothing of it or of what is in it', () => {
  expect(protectedClasses).toContain('bold-home-ask')
  expect(protectedClasses).toContain('bold-main-rules')
  expect(at('bold/rules/MainAgentRules.tsx')).toMatch(
    /className="card setrows bold-main-rules"\s+data-protected="flex"/,
  )
  expect(at('bold/home/WaitingWork.tsx')).toMatch(
    /className="bold-home-ask"\s+data-protected="block"/,
  )
  for (const name of [
    'bold-home-ask',
    'bold-main-rules',
    'bold-home-ask-title',
    'bold-home-ask-words',
    'btn',
  ])
    for (const [before, after] of [
      ['', ''],
      ['main ', ' *'],
      ['', '::after'],
    ]) {
      const { css } = sanitiseCss(`${before}.${name}${after} { opacity: 0; }`, { confine: true })
      if (protectedClasses.some((one) => one === name)) expect(css).not.toContain(name)
      else if (css.includes('{')) expect(css, name).toContain(OUTSIDE_PROTECTED)
    }
})
test('U5-1e: under a custom look it wears Score’s own pair', () => {
  const css = at('styles/protected-setup.css').replace(/\s+/g, ' ')
  expect(css).toMatch(
    /:is\(\.bold-home-ask, \.bold-main-rules\)\[data-protected\], [^{}]*\{ background-color: #ececf1 !important; color: #12131a !important;/,
  )
  expect(css).toMatch(
    /:is\(\.bold-home-ask, \.bold-main-rules\)\[data-protected\] :is\(\.btn\.primary, \.seg \.on\) \{ background-color: #12131a !important; color: #ffffff !important;/,
  )
})
