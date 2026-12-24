import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { protectedClasses } from '../themes/protected-surfaces.ts'
import { OUTSIDE_PROTECTED, sanitiseCss } from '../themes/sanitise.ts'

// U5-1e: no theme hides, covers or relabels work that waits for the person's Start (RT.U5-1).

const at = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8')

test('U5-1e: the card is a protected surface, and a look says nothing of it or of what is in it', () => {
  expect(protectedClasses).toContain('bold-home-ask')
  expect(at('bold/home/WaitingWork.tsx')).toMatch(
    /className="bold-home-ask"\s+data-protected="block"/,
  )
  for (const name of ['bold-home-ask', 'bold-home-ask-title', 'bold-home-ask-words', 'btn'])
    for (const [before, after] of [
      ['', ''],
      ['main ', ' *'],
      ['', '::after'],
    ]) {
      const { css } = sanitiseCss(`${before}.${name}${after} { opacity: 0; }`, { confine: true })
      if (name === 'bold-home-ask') expect(css).not.toContain(name)
      else if (css.includes('{')) expect(css, name).toContain(OUTSIDE_PROTECTED)
    }
})
test('U5-1e: under a custom look it wears Score’s own pair', () => {
  const css = at('styles/protected-setup.css').replace(/\s+/g, ' ')
  expect(css).toMatch(
    /\.bold-home-ask\[data-protected\], [^{}]*\{ background-color: #ececf1 !important; color: #12131a !important;/,
  )
  expect(css).toMatch(
    /\.bold-home-ask\[data-protected\] \.btn\.primary \{ background-color: #12131a !important; color: #ffffff !important;/,
  )
})
