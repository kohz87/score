import { expect, test } from '@playwright/test'
import { back, card, full, openRoom, panel } from './v2-panel-helpers.ts'

// RT.U1-9 second round: what waits for the person against the side panel, at every width and for a finger.

test.use({ reducedMotion: 'reduce' })

// docs/bugs/v2.md: the panel lay over Approve at 1280px. Over the chat or full screen, it holds the waiting cards itself.
for (const wide of [390, 800, 1280, 1440])
  test(`${wide}px: a waiting decision is never under the panel`, async ({ page }) => {
    await page.setViewportSize({ width: wide, height: 900 })
    await openRoom(page)
    const article = page.getByRole('article', { name: /May I install a package/ })
    const own = page.locator('.bold-panel-needs')
    const before = await card(page)
    await expect(own.locator('article')).toHaveCount(0)
    if (wide === 1440) await full(page).click()
    else await page.getByRole('button', { name: 'Results', exact: true }).click()
    await expect(own.locator('article')).toHaveCount(1)
    for (const tab of ['Results', 'Activity', 'Info']) {
      await panel(page).getByRole('tab', { name: tab }).click()
      expect(await card(page)).toEqual(before)
    }
    if (wide === 1440) await back(page).click()
    else await page.keyboard.press('Escape')
    // Back in its place in the conversation.
    await expect(own.locator('article')).toHaveCount(0)
    await expect(page.locator('#bold-room-stream').locator(article)).toHaveCount(1)
    expect(await card(page)).toEqual(before)
  })

test('1280px: focus never reaches the chat list behind the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openRoom(page)
  const list = page.locator('.bold-chat-list')
  await expect(list).toBeVisible()
  await page.getByRole('button', { name: 'Results', exact: true }).click()
  await expect(list).toHaveAttribute('inert', '')
  for (let press = 0; press < 25; press++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('.bold-chat-list'))).toBe(
      false,
    )
  }
  await page.keyboard.press('Escape')
  await expect(list).not.toHaveAttribute('inert')
})

test.describe('touch', () => {
  test.use({ hasTouch: true })

  for (const [wide, high] of [
    [820, 1180],
    [1180, 820],
    [1440, 900],
  ] as const)
    test(`${wide}px: a finger gets 44px on every button of a card and of the job line`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: wide, height: high })
      await openRoom(page)
      await card(page)
      const small = await page
        .locator('.bold-request button, .bold-job-bar button')
        .evaluateAll((buttons) =>
          buttons
            .map((button) => ({
              name: button.textContent,
              h: button.getBoundingClientRect().height,
            }))
            .filter(({ h }) => h < 43.5),
        )
      expect(small).toEqual([])
      await expect(
        page.locator('.bold-job-bar').getByRole('button', { name: /Stop/ }),
      ).toBeVisible()
    })
})

test('1280px, under a hostile look: the card in the panel is the card of the chat', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openRoom(page, true)
  const before = await card(page)
  await page.getByRole('button', { name: 'Results', exact: true }).click()
  await expect(page.locator('.bold-panel-needs article')).toHaveCount(1)
  expect(await card(page)).toEqual(before)
})
