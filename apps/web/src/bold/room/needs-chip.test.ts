import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { coversAll } from './needs-jump.ts'
import { waitingCards } from './needs-jump-dom.ts'

// RT.U1-8: the jump chip may be hidden only while the job line's "Show what waits" leads to every card out of view.
const css = readFileSync(`${__dirname}/bold-room-needs.css`, 'utf8')
const bar = readFileSync(`${__dirname}/JobBar.tsx`, 'utf8')

test('the chip is hidden by one rule, which matches the class of the job line’s link', () => {
  const hiding = [...css.matchAll(/([^{}]*\.bold-needs-jump[^{}]*)\{([^}]*)\}/g)].filter((rule) =>
    /visibility:\s*hidden|display:\s*none|opacity:\s*0\b/.test(rule[2]!),
  )
  expect(hiding.map((rule) => rule[1]!.replace(/\/\*[\s\S]*?\*\//g, '').trim())).toEqual([
    "[data-ui='bold'] .roomcol:has(.bold-job-bar-needs[data-covers='all']) .bold-needs-jump",
  ])
  // That class is on the link's button alone, drawn only when there is a card to go to.
  expect(bar.match(/bold-job-bar-needs/g)).toHaveLength(1)
  expect(bar).toMatch(/job\.needsYou && jump && \(\s*<button[^>]*?className="bold-job-bar-needs"/)
})

test('the link covers everything only when no other job’s card, and no card without a job, is out of view', () => {
  const view = { top: 0, bottom: 100 }
  const card = fc.record({
    job: fc.option(fc.constantFrom('job-1', 'job-2'), { nil: undefined }),
    top: fc.integer({ min: -300, max: 300 }),
    height: fc.integer({ min: 1, max: 150 }),
  })
  fc.assert(
    fc.property(fc.array(card, { maxLength: 6 }), (cards) => {
      const all = cards.map((c, i) => ({ key: `${i}`, top: c.top, bottom: c.top + c.height }))
      const own = all.filter((_, i) => cards[i]!.job === 'job-1')
      const missed = all.filter((c) => (c.bottom <= 0 || c.bottom > 100) && !own.includes(c))
      expect(coversAll(view, all, own)).toBe(missed.length === 0)
    }),
  )
})

test('with a job given, only that job’s cards are waiting cards', () => {
  const job = fc.option(fc.constantFrom('job-1', 'job-2', 'job-3'), { nil: undefined })
  fc.assert(
    fc.property(fc.array(job, { maxLength: 6 }), job, (jobs, wanted) => {
      const scroller = document.createElement('div')
      jobs.forEach((id, index) => {
        const card = document.createElement('article')
        card.dataset['pinKey'] = `card-${index}`
        if (id) card.dataset['pinJob'] = id
        card.getBoundingClientRect = () => ({ top: 0, bottom: 10, height: 10 }) as DOMRect
        scroller.append(card)
      })
      expect(waitingCards(scroller, wanted).map((card) => card.key)).toEqual(
        jobs.flatMap((id, i) => (wanted === undefined || id === wanted ? [`card-${i}`] : [])),
      )
    }),
  )
})

test('"2 need you" is 44px high for a finger, its row too, and no look makes it lower', () => {
  const read = (path: string) => readFileSync(`${__dirname}/${path}`, 'utf8').replace(/\s+/g, ' ')
  const phone = read('bold-room-responsive.css').split('@media (max-width: 900px) {')[1]!
  expect(phone).toMatch(/\.bold-needs-chip-row \{ height: 44px; \}/)
  expect(phone).toMatch(/\.bold-needs-jump \{ min-height: 44px; \}/)
  expect(read('../../styles/protected-setup.css')).toMatch(
    /@media \(max-width: 900px\) \{ html\[data-look='custom'\] \.bold-needs-jump\[data-protected\] \{ min-height: 44px !important; \}/,
  )
})
