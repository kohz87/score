import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Where another request just was, a press doesn't count for a moment, and the page shows it (press-guard.ts). This waits for that
 * sign to go, as a person does. What will be pressed comes into view first: scrolling can bring it to such a place too.
 */
export async function pressReady(where: Page | Locator) {
  if (!('goto' in where)) await where.scrollIntoViewIfNeeded()
  const page = 'goto' in where ? where : where.page()
  // The sign comes with the next picture.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  await expect(page.locator('[data-settling]')).toHaveCount(0)
}
