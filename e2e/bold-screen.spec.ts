import { expect, test, type Page } from '@playwright/test'
import { keeperWorks } from './left-agents.ts'
import { pair } from './pair.ts'
import { chooseMore } from './shell.ts'

/** The step list shows the five newest; older steps are behind "Full history" in the ⋯ menu. */
async function fullHistory(page: Page) {
  const steps = page.getByRole('region', { name: 'What keeper did' })
  await steps.getByRole('listitem').first().waitFor()
  await chooseMore(page, 'Full history')
}

// 2.6.0: Watch is the replay on the agent's screen page (board D) on the seeded fake team.

test.use({ reducedMotion: 'reduce' })

const sizes = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const

for (const size of sizes) {
  test.describe(size.name, () => {
    test.beforeEach(async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await pair(page)
      await page.setViewportSize({ width: size.width, height: size.height })
    })

    test(`the old Watch address opens the screen page and keeps its query (${size.name})`, async ({
      page,
    }) => {
      await page.goto('/b/watch/keeper?x=1')
      await expect(page).toHaveURL(/\/b\/screen\/keeper\?x=1$/)
      await expect(page.getByRole('heading', { name: 'keeper’s desktop' })).toBeVisible()
      await page.goto('/watch/keeper')
      await expect(page).toHaveURL(/\/b\/screen\/keeper$/)
    })

    test(`scrub, jump to a step, swap a small frame in, then go live (${size.name})`, async ({
      page,
    }) => {
      await keeperWorks(page, 'Tidy the activity feed')
      await page.goto('/b/screen/keeper')
      await expect(page.getByRole('heading', { name: 'keeper’s desktop' })).toBeVisible()
      // Never a remote desktop: nothing on the page types into the agent.
      await expect(page.locator('input:not([type="range"]), textarea')).toHaveCount(0)
      await expect(page.getByText('Watching · read-only')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Back to live', pressed: true })).toBeVisible()
      // One desktop: the live picture, and no recorded window beside it.
      await expect(page.getByAltText('keeper’s screen, live')).toBeVisible()
      await expect(page.getByRole('group', { name: 'Terminal' })).toHaveCount(0)

      await fullHistory(page)
      await page
        .getByRole('region', { name: 'What keeper did' })
        .getByRole('button', { name: /Edited src/ })
        .last()
        .click()
      await expect(page.getByText(/^replay · step \d+ of \d+$/)).toBeVisible()
      await expect(page.getByAltText('keeper’s screen, live')).toHaveCount(0)
      // The group has no box of its own: its windows stand on the desktop.
      await expect(
        page.getByRole('group', { name: 'Other windows' }).getByRole('button').first(),
      ).toBeVisible()
      await chooseMore(page, 'Back 30 seconds')
      await expect(page.getByText(/^replay · step \d+ of \d+$/)).toBeVisible()
      // The slider is worked with the keys alone, and End is live.
      const slider = page.getByRole('slider', { name: 'Recorded steps' })
      await slider.press('Home')
      await expect(page.getByText(/^replay · step 1 of \d+$/)).toBeVisible()
      await slider.press('End')
      await expect(page.getByAltText('keeper’s screen, live')).toBeVisible()
      await page
        .getByRole('region', { name: 'What keeper did' })
        .getByRole('button', { name: /Edited src/ })
        .last()
        .click()

      const small = page.getByRole('group', { name: 'Other windows' }).getByRole('button').first()
      const name = (await small.getAttribute('aria-label')) ?? ''
      await small.click()
      await expect(
        page.getByRole('group', { name: 'Other windows' }).getByRole('button', { name }),
      ).toHaveCount(0)

      await page.getByRole('button', { name: 'Back to live' }).click()
      await expect(page.getByRole('button', { name: 'Back to live', pressed: true })).toBeVisible()
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(1)
    })

    test(`pause, copy the resume command and open another screen (${size.name})`, async ({
      page,
    }) => {
      await page.goto('/b/screen/keeper')
      await chooseMore(page, 'Pause keeper')
      await chooseMore(page, 'Resume keeper')
      await page.getByRole('button', { name: 'More actions' }).click()
      await expect(page.getByRole('menuitem', { name: 'Pause keeper' })).toBeVisible()
      await page.keyboard.press('Escape')

      await chooseMore(page, /Copy the command to continue/)
      await expect(page.getByRole('status').filter({ hasText: 'hermes -p keeper' })).toBeVisible()

      await page.getByRole('button', { name: 'More actions' }).click()
      await page
        .getByRole('menuitem', { name: /’s desktop$/ })
        .first()
        .click()
      await expect(page).toHaveURL(/\/b\/screen\/(?!keeper$)[^/]+$/)
    })
  })
}
