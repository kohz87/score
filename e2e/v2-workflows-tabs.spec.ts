import { expect, test, type Page } from '@playwright/test'
import { inspector, openRecipes, showText } from './bold-recipes-helpers.ts'
import { pair } from './pair.ts'

// Owner, 2026-11-10, kept for RT.U1-3: the Designer · Scheduled · Runs views sit at the same place on every Workflows
// page, so switching between them doesn't move them. Also by keyboard, with no sideways scroll, in both themes and with
// reduced motion, and an unsaved workflow still asks before a view takes its place.

const VIEWS = [
  { name: 'Designer', path: '/b/workflows' },
  { name: 'Scheduled', path: '/b/workflows/scheduled' },
  { name: 'Runs', path: '/b/workflows/runs' },
] as const

const views = (page: Page) => page.getByRole('navigation', { name: 'Workflows views' })

async function noSideScroll(page: Page, label: string) {
  const extra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(extra, label).toBeLessThanOrEqual(0)
}

for (const scheme of ['dark', 'light'] as const) {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1000, height: 800 },
    { width: 390, height: 844 },
  ]) {
    test.describe(`${scheme} ${size.width}px`, () => {
      test.use({ viewport: size, colorScheme: scheme, reducedMotion: 'reduce' })

      test('the views stay put, work by keyboard and nothing scrolls sideways', async ({
        page,
      }) => {
        await pair(page)
        const boxes: { x: number; y: number }[] = []
        for (const view of VIEWS) {
          await page.goto(view.path)
          const link = views(page).getByRole('link', { name: 'Designer' })
          await expect(link).toBeVisible()
          await expect(views(page).getByRole('link', { name: view.name })).toHaveAttribute(
            'aria-current',
            'page',
          )
          await page.evaluate(() => document.fonts.ready)
          const box = (await link.boundingBox())!
          boxes.push({ x: Math.round(box.x), y: Math.round(box.y) })
          if (size.width <= 600) expect(box.height).toBeGreaterThanOrEqual(44)
          await noSideScroll(page, `${view.name} at ${size.width}`)
        }
        for (const box of boxes.slice(1)) expect(box, JSON.stringify(boxes)).toEqual(boxes[0])

        await page.goto('/b/workflows')
        await views(page).getByRole('link', { name: 'Designer' }).focus()
        for (const view of VIEWS.slice(1)) {
          await page.keyboard.press('Tab')
          const link = views(page).getByRole('link', { name: view.name })
          await expect(link).toBeFocused()
          expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none')
        }
        await page.keyboard.press('Enter')
        await expect(page).toHaveURL(/\/b\/workflows\/runs$/)

        await openRecipes(page, 'new')
        await noSideScroll(page, `the editor at ${size.width}`)
      })
    })
  }
}

test('an unsaved workflow asks before Scheduled or Runs takes its place', async ({ page }) => {
  await pair(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openRecipes(page, 'new')
  await showText(page)
  await inspector(page).getByLabel('Title').fill('Changed, not saved')
  for (const name of ['Scheduled', 'Runs']) {
    const asked = page.waitForEvent('dialog').then((prompt) => prompt.dismiss())
    await views(page).getByRole('link', { name }).click({ noWaitAfter: true })
    await asked
    await expect(page).toHaveURL(/\/b\/workflows\/new$/)
    await expect(inspector(page).getByLabel('Title')).toHaveValue('Changed, not saved')
  }
})
