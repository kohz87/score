import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { protectedClasses } from '../themes/protected-surfaces.ts'
import { OUTSIDE_PROTECTED, sanitiseCss } from '../themes/sanitise.ts'

// U5-1e: no theme hides, covers or relabels work that waits for the person's Start, nor what the main agent may do by itself (RT.U5-1),
// nor the brief, its suggestions and the switches of looking around.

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
  expect(protectedClasses).toContain('bold-brief')
  expect(protectedClasses).toContain('bold-looking')
  const brief = at('bold/home/MorningBrief.tsx')
  expect(brief).toMatch(/className="bold-brief shut"\s+data-protected="flex"/)
  expect(brief).toMatch(/className="bold-brief"\s+data-protected="block"/)
  for (const file of ['bold/rules/LookAroundCard.tsx', 'bold/rules/BriefCard.tsx'])
    expect(at(file)).toMatch(/className="card setrows bold-looking"\s+data-protected="flex"/)
  // RT.U5-6: the line about words from outside, what a task needs, and one press for several.
  expect(at('bold/home/OutsideLine.tsx')).toMatch(
    /className="bold-home-outside" data-protected="flex"/,
  )
  expect(at('bold/GiftTasks.tsx')).toMatch(
    /className="bold-several bold-gift" data-protected="flex"/,
  )
  const opening = at('bold/OpeningText.tsx')
  expect(opening).toMatch(/'bold-opening is-folded' : 'bold-opening'\}\s+data-protected="block"/)
  expect(opening).toMatch(/className="bold-opening-outside" data-protected="block"/)
  expect(opening).toMatch(/className="bold-opening-mark" data-protected="block"/)
  expect(at('bold/SeveralTasks.tsx')).toMatch(/className="bold-several" data-protected="flex"/)
  expect(
    at('bold/TaskNeed.tsx').match(/className="bold-need" data-protected="flex"/g),
  ).toHaveLength(2)
  for (const name of [
    'bold-home-ask',
    'bold-home-outside',
    'bold-need',
    'bold-several',
    'bold-main-rules',
    'bold-brief',
    'bold-looking',
    'bold-suggestion',
    'bold-brief-whole',
    'bold-home-ask-title',
    'bold-opening',
    'bold-opening-outside',
    'bold-opening-mark',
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
    /:is\( ?\.bold-home-ask, \.bold-home-outside, \.bold-several, \.bold-main-rules, \.bold-brief, \.bold-looking ?\)\[data-protected\], [^{}]*\{ background-color: #ececf1 !important; color: #12131a !important;/,
  )
  expect(css).toMatch(
    /:is\( ?\.bold-home-ask, \.bold-home-outside, \.bold-several, \.bold-main-rules, \.bold-brief, \.bold-looking ?\)\[data-protected\] :is\(\.btn\.primary, \.seg \.on, \.chip\.on\) \{ background-color: #12131a !important; color: #ffffff !important;/,
  )
})
