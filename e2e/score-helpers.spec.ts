import { expect, test, type Page } from '@playwright/test'
import { streamOf } from './bold-chat-helpers.ts'
import { openWorker, send } from './score-worker.ts'

// RT.R4 in fake mode: two helpers of a Score agent, one of them with a card, and Stop for all of them.

const cardOf = (page: Page) =>
  page
    .locator('[data-protected]')
    .filter({ hasText: 'rm -rf build' })
    .filter({ has: page.getByRole('button', { name: 'Approve', exact: true }) })

for (const width of [1280, 390])
  test(`two helpers: one asks, both come back; then Stop ends them, at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width, height: 844 })
    await openWorker(page)
    await send(page, 'Tidy up [fake:delegate-asks 2]')
    await expect(cardOf(page).first()).toBeVisible({ timeout: 15_000 })
    await cardOf(page).first().getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(streamOf(page)).toContainText('Helper 2 (done)', { timeout: 20_000 })
    await expect(cardOf(page)).toHaveCount(0)

    await send(page, 'Once more [fake:delegate-asks 2]')
    await expect(cardOf(page).first()).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: /^Stop/ }).first().click()
    await expect(cardOf(page)).toHaveCount(0, { timeout: 15_000 })
  })
