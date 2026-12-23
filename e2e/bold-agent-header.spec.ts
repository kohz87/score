import { expect, test, type Page } from '@playwright/test'
import { pair } from './pair.ts'

// Owner, 2026-10-26: on the agent page "Team" sat higher than the "/" beside it, and the header's actions did not line
// up. RT.U1-10 gave the way back its own line and dropped the "/"; the rest must still line up. (Decision 180: "Look at its
// screen" and Remove moved into the ⋯ menu, so Message and Pause are the pills to line up.)

/** The vertical middle of an element's own text (not its box). */
async function textMiddle(page: Page, selector: string, text: string): Promise<number> {
  return page.evaluate(
    ([sel, wanted]) => {
      const el = [...document.querySelectorAll(sel)].find((node) =>
        node.textContent?.includes(wanted),
      )
      if (!el) throw new Error(`no ${sel} with ${wanted}`)
      const range = document.createRange()
      range.selectNodeContents(el)
      const r = range.getBoundingClientRect()
      return r.top + r.height / 2
    },
    [selector, text] as const,
  )
}

for (const size of [
  { name: 'desktop', width: 1298, height: 800 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`the agent page header's text lines up at ${size.name}`, async ({ page }) => {
    await pair(page)
    // With the terminal offered the ⋯ menu holds a link and a button; the screen's link stands in the head.
    await page.route('**/api/session/security', async (route) => {
      const response = await route.fetch()
      await route.fulfill({
        response,
        json: { ...(await response.json()), terminal: true, terminalUnavailable: null },
      })
    })
    await page.setViewportSize({ width: size.width, height: size.height })
    await page.goto('/b/agents/builder')
    await expect(page.getByRole('heading', { name: 'builder', level: 1 })).toBeVisible()
    // The way back stands on a line of its own, its arrow and word level.
    const back = (await page.getByRole('link', { name: 'Back to agents' }).boundingBox())!
    const title = (await page.getByRole('heading', { name: 'builder', level: 1 }).boundingBox())!
    expect(back.y + back.height).toBeLessThanOrEqual(title.y)
    if (size.name === 'desktop') {
      const message = await textMiddle(page, '.bold-agent-actions .btn', 'Message')
      const pause = await textMiddle(page, '.bold-agent-actions .btn', 'Pause')
      expect(Math.abs(message - pause)).toBeLessThanOrEqual(1)
      // The role sits on the name's baseline: a smaller line's box ends a little higher.
      const textBottom = (sel: string) =>
        page.evaluate((selector) => {
          const range = document.createRange()
          range.selectNodeContents(document.querySelector(selector)!)
          return range.getBoundingClientRect().bottom
        }, sel)
      const name = await textBottom('.bold-agent-namerow h1')
      const role = await textBottom('.bold-agent-namerow .bold-agent-role')
      expect(Math.abs(name - role)).toBeLessThanOrEqual(6)
    }
    // The ⋯ menu's items start at the same left edge, whether a link or a button.
    await page.getByRole('button', { name: 'More actions' }).click()
    const lefts = await page.getByRole('menuitem').evaluateAll((items) =>
      items.map((item) => {
        const range = document.createRange()
        range.selectNodeContents(item)
        return Math.round(range.getBoundingClientRect().left)
      }),
    )
    expect(lefts.length).toBeGreaterThan(1)
    expect(new Set(lefts).size).toBe(1)
  })
}
