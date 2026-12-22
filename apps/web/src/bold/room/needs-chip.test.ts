import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { waitingCards } from './needs-jump-dom.ts'

// RT.U1-8: the jump chip may be hidden only while the job line draws "Show what waits".
const css = readFileSync(`${__dirname}/bold-room-needs.css`, 'utf8')
const bar = readFileSync(`${__dirname}/JobBar.tsx`, 'utf8')

test('the chip is hidden by one rule, which matches the class of the job line’s link', () => {
  const hiding = [...css.matchAll(/([^{}]*\.bold-needs-jump[^{}]*)\{([^}]*)\}/g)].filter((rule) =>
    /visibility:\s*hidden|display:\s*none|opacity:\s*0\b/.test(rule[2]!),
  )
  expect(hiding.map((rule) => rule[1]!.replace(/\/\*[\s\S]*?\*\//g, '').trim())).toEqual([
    "[data-ui='bold'] .roomcol:has(.bold-job-bar-needs) .bold-needs-jump",
  ])
  // That class is on the link's button alone, drawn only when there is a card to go to.
  expect(bar.match(/bold-job-bar-needs/g)).toHaveLength(1)
  expect(bar).toMatch(/job\.needsYou && jump && \(\s*<button[^>]*?className="bold-job-bar-needs"/)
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
